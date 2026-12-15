"""
TikTok to Google Drive Parallel Syncer (via Google Apps Script).

- Downloads up to 30 items concurrently (videos in H.264 MP4 + photo slides).
- Strictly skips audio-only files (.mp3, .m4a, etc.).
- Saves history.json checkpoints every 20 items so pausing/restarting never
  re-downloads already uploaded items.
"""

import asyncio
import base64
import json
import mimetypes
import os
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

import aiohttp

ROOT_DIR = Path(__file__).resolve().parent.parent
ACCOUNTS_FILE = ROOT_DIR / "accounts.json"
GAS_URL = os.environ.get("GDRIVE_GAS_URL", "").lstrip("\ufeff").strip()
GAS_SECRET = os.environ.get("GDRIVE_GAS_SECRET", "tiktok-sync-secret").lstrip("\ufeff").strip()
TIKTOK_COOKIES = os.environ.get("TIKTOK_COOKIES", "").lstrip("\ufeff").strip()
TIKWM_API = "https://www.tikwm.com/api/"

AUDIO_EXTS = {".mp3", ".m4a", ".aac", ".wav", ".ogg", ".opus", ".flac"}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


async def run_cmd(*args: str) -> tuple[int, str, str]:
    """Run an external command asynchronously and return (returncode, stdout, stderr)."""
    proc = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    return (
        proc.returncode or 0,
        stdout.decode("utf-8", errors="replace"),
        stderr.decode("utf-8", errors="replace"),
    )


def load_config() -> dict[str, Any]:
    """Load accounts.json configuration."""
    if not ACCOUNTS_FILE.exists():
        return {
            "drive_folder": "TikTokSync",
            "max_concurrent_downloads": 30,
            "paused": False,
            "accounts": [],
        }
    with ACCOUNTS_FILE.open("r", encoding="utf-8") as f:
        return json.load(f)


async def gas_post(
    session: aiohttp.ClientSession,
    payload: dict[str, Any],
    upload_sem: asyncio.Semaphore | None = None,
) -> dict[str, Any]:
    """Send a JSON request to the Google Apps Script Web App with retry."""
    body = {"secret": GAS_SECRET, **payload}
    last_err: Exception | None = None

    for attempt in range(4):
        try:
            if upload_sem:
                async with upload_sem:
                    async with session.post(GAS_URL, json=body, timeout=180) as resp:
                        text = await resp.text()
            else:
                async with session.post(GAS_URL, json=body, timeout=180) as resp:
                    text = await resp.text()

            data = json.loads(text)
            if not data.get("ok"):
                raise RuntimeError(data.get("error") or f"GAS error: {text[:200]}")
            return data
        except Exception as exc:
            last_err = exc
            await asyncio.sleep(2 * (attempt + 1))

    raise RuntimeError(f"GAS failed after retries: {last_err}")


async def load_history(session: aiohttp.ClientSession, drive_folder: str) -> dict[str, Any]:
    """Fetch history.json from Google Drive via Apps Script."""
    try:
        res = await gas_post(session, {"action": "get_history", "drive_folder": drive_folder})
        history = res.get("history")
        return history if isinstance(history, dict) else {}
    except Exception as exc:
        print(f"[WARN] Could not load history.json, starting fresh: {exc}")
        return {}


async def save_history(
    session: aiohttp.ClientSession, drive_folder: str, history: dict[str, Any]
) -> None:
    """Save updated history.json back to Google Drive via Apps Script."""
    try:
        await gas_post(
            session,
            {"action": "save_history", "drive_folder": drive_folder, "history": history},
        )
    except Exception as exc:
        print(f"[WARN] Failed to save history.json: {exc}")


async def upload_directory_to_drive(
    session: aiohttp.ClientSession,
    upload_sem: asyncio.Semaphore,
    item_dir: Path,
    drive_folder: str,
    username: str,
) -> bool:
    """Upload valid video/image files inside item_dir to Google Drive (skip audio)."""
    files = [
        p
        for p in item_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in (VIDEO_EXTS | IMAGE_EXTS)
    ]
    if not files:
        return False

    for file_path in files:
        if file_path.stat().st_size > 36 * 1024 * 1024:
            print(f"[SKIP] {file_path.name} > 36MB (Apps Script limit)")
            continue
        rel = file_path.relative_to(item_dir)
        subfolder = rel.parent.as_posix() if rel.parent != Path(".") else ""
        mime_type, _ = mimetypes.guess_type(file_path.name)
        encoded = base64.b64encode(file_path.read_bytes()).decode("ascii")

        await gas_post(
            session,
            {
                "action": "upload",
                "drive_folder": drive_folder,
                "username": username,
                "subfolder": subfolder,
                "filename": file_path.name,
                "mime_type": mime_type or "application/octet-stream",
                "data": encoded,
            },
            upload_sem=upload_sem,
        )
    return True


async def fetch_posts_ytdlp(username: str, cookies_file: Path | None) -> list[dict[str, str]]:
    """Fetch post IDs and URLs for a TikTok user via yt-dlp flat-playlist."""
    url = f"https://www.tiktok.com/@{username}"
    cmd = ["yt-dlp", "--flat-playlist", "--dump-json", "--no-warnings", url]
    if cookies_file:
        cmd.extend(["--cookies", str(cookies_file)])

    code, out, err = await run_cmd(*cmd)
    if code != 0:
        print(f"[INFO] yt-dlp listing for @{username} returned {code}: {err.strip()[:200]}")
        return []

    posts: list[dict[str, str]] = []
    for line in out.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
            vid = str(item.get("id") or "")
            if vid:
                posts.append(
                    {
                        "id": vid,
                        "url": item.get("webpage_url") or f"https://www.tiktok.com/@{username}/video/{vid}",
                    }
                )
        except json.JSONDecodeError:
            continue
    return posts


async def fetch_posts_tikwm(session: aiohttp.ClientSession, username: str) -> list[dict[str, Any]]:
    """Fetch all user posts via TikWM API, including direct video/image URLs for fast download."""
    posts: list[dict[str, Any]] = []
    cursor = "0"
    has_more = True

    while has_more:
        params = {"unique_id": username, "count": "33", "cursor": cursor}
        try:
            async with session.get(f"{TIKWM_API}user/posts", params=params, timeout=20) as resp:
                if resp.status != 200:
                    break
                payload = await resp.json()
        except Exception as exc:
            print(f"[WARN] TikWM listing failed for @{username}: {exc}")
            break

        data = payload.get("data") or {}
        videos = data.get("videos") or []
        for v in videos:
            vid = str(v.get("video_id") or "")
            if vid:
                posts.append(
                    {
                        "id": vid,
                        "url": f"https://www.tiktok.com/@{username}/video/{vid}",
                        "direct_video": v.get("hdplay") or v.get("play") or "",
                        "direct_images": v.get("images") or [],
                    }
                )

        has_more = bool(data.get("hasMore"))
        cursor = str(data.get("cursor") or "0")
        if not videos:
            break
        await asyncio.sleep(0.4)

    return posts


async def download_slide_or_fallback(
    session: aiohttp.ClientSession,
    tikwm_sem: asyncio.Semaphore,
    post_url: str,
    dest_dir: Path,
    vid: str,
) -> bool:
    """Download photo slide images ONLY (no audio) or MP4 video via TikWM (rate-limited)."""
    data: dict[str, Any] = {}
    for attempt in range(3):
        async with tikwm_sem:
            try:
                async with session.get(TIKWM_API, params={"url": post_url, "hd": "1"}, timeout=30) as resp:
                    if resp.status == 200:
                        payload = await resp.json()
                        data = payload.get("data") or {}
                        if data:
                            await asyncio.sleep(0.35)
                            break
            except Exception:
                pass
            await asyncio.sleep(0.8 * (attempt + 1))

    if not data:
        return False
    images = data.get("images") or []
    if images:
        slide_dir = dest_dir / vid
        slide_dir.mkdir(parents=True, exist_ok=True)

        async def _dl_img(idx: int, img_url: str) -> None:
            async with session.get(img_url, timeout=30) as img_resp:
                if img_resp.status == 200:
                    (slide_dir / f"slide_{idx:02d}.jpg").write_bytes(await img_resp.read())

        await asyncio.gather(*[_dl_img(idx, url) for idx, url in enumerate(images, start=1)])
        return any(slide_dir.iterdir())

    play_url = data.get("hdplay") or data.get("play")
    if play_url:
        async with session.get(play_url, timeout=60) as v_resp:
            if v_resp.status == 200:
                (dest_dir / f"{vid}.mp4").write_bytes(await v_resp.read())
                return True

    return False


async def process_post(
    sem: asyncio.Semaphore,
    upload_sem: asyncio.Semaphore,
    tikwm_sem: asyncio.Semaphore,
    session: aiohttp.ClientSession,
    username: str,
    post: dict[str, Any],
    drive_folder: str,
    cookies_file: Path | None,
    tmp_root: Path,
) -> str | None:
    """Download one post (direct CDN fast-path, then yt-dlp/TikWM fallback) and upload to Drive."""
    vid = post["id"]
    post_url = post["url"]
    direct_images: list[str] = post.get("direct_images") or []
    direct_video: str = post.get("direct_video") or ""

    async with sem:
        item_dir = tmp_root / f"{username}_{vid}"
        item_dir.mkdir(parents=True, exist_ok=True)
        try:
            got_media = False

            # Fast-path 1: Direct photo slide images
            if direct_images:
                slide_dir = item_dir / vid
                slide_dir.mkdir(parents=True, exist_ok=True)

                async def _dl_direct_img(idx: int, img_url: str) -> None:
                    try:
                        async with session.get(img_url, timeout=30) as img_resp:
                            if img_resp.status == 200:
                                (slide_dir / f"slide_{idx:02d}.jpg").write_bytes(await img_resp.read())
                    except Exception:
                        pass

                await asyncio.gather(*[_dl_direct_img(i, u) for i, u in enumerate(direct_images, start=1)])
                got_media = any(slide_dir.iterdir())

            # Fast-path 2: Direct CDN MP4 video (no subprocess overhead)
            if not got_media and direct_video:
                try:
                    async with session.get(direct_video, timeout=60) as v_resp:
                        if v_resp.status == 200:
                            (item_dir / f"{vid}.mp4").write_bytes(await v_resp.read())
                            got_media = True
                except Exception:
                    pass

            # Fallback: yt-dlp -> TikWM detail
            if not got_media:
                cmd = [
                    "yt-dlp",
                    "--no-warnings",
                    "--no-part",
                    "-S",
                    "vcodec:h264,ext:mp4:m4a",
                    "-f",
                    "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
                    "-o",
                    str(item_dir / "%(id)s.%(ext)s"),
                    post_url,
                ]
                if cookies_file:
                    cmd.extend(["--cookies", str(cookies_file)])

                await run_cmd(*cmd)

                for f in list(item_dir.iterdir()):
                    if f.is_file() and f.suffix.lower() in AUDIO_EXTS:
                        f.unlink(missing_ok=True)

                has_video = any(
                    f.is_file() and f.suffix.lower() in VIDEO_EXTS for f in item_dir.iterdir()
                )
                if not has_video:
                    ok = await download_slide_or_fallback(session, tikwm_sem, post_url, item_dir, vid)
                    if not ok:
                        print(f"[FAIL] @{username} -> {vid}")
                        return None

            try:
                uploaded = await upload_directory_to_drive(
                    session, upload_sem, item_dir, drive_folder, username
                )
                if not uploaded:
                    return None
            except Exception as exc:
                print(f"[UPLOAD FAIL] @{username} -> {vid}: {exc}")
                return None

            print(f"[OK] @{username} -> {vid}")
            return vid
        finally:
            shutil.rmtree(item_dir, ignore_errors=True)


async def sync_account(
    sem: asyncio.Semaphore,
    upload_sem: asyncio.Semaphore,
    tikwm_sem: asyncio.Semaphore,
    session: aiohttp.ClientSession,
    username: str,
    drive_folder: str,
    history: dict[str, Any],
    cookies_file: Path | None,
    tmp_root: Path,
) -> None:
    """Check a single TikTok account and download all unseen posts in parallel."""
    clean_user = username.strip().lstrip("@")
    if not clean_user:
        return

    print(f"\n=== Checking @{clean_user} ===")
    posts = await fetch_posts_tikwm(session, clean_user)
    if not posts:
        posts = await fetch_posts_ytdlp(clean_user, cookies_file)

    if not posts:
        print(f"[INFO] No posts found for @{clean_user} (account empty, private, or rate-limited).")
        return

    seen = set(history.get(clean_user, []))
    totals_map = history.get("__totals__")
    if not isinstance(totals_map, dict):
        totals_map = {}
    totals_map[clean_user] = len(posts)
    history["__totals__"] = totals_map
    pending = [p for p in posts if p["id"] not in seen]
    total_pending = len(pending)
    print(f"[INFO] @{clean_user}: {len(posts)} total found, {total_pending} new to download.")

    if not pending:
        return

    start_ts = time.time()
    # Process first item sequentially to ensure the account folder is created once (prevents duplicate folders)
    first_vid = await process_post(
        sem, upload_sem, tikwm_sem, session, clean_user, pending[0], drive_folder, cookies_file, tmp_root
    )
    done_count = 1
    if first_vid:
        seen.add(first_vid)
        history[clean_user] = sorted(seen)

    remaining = pending[1:]
    if remaining:
        batch_size = 100
        for i in range(0, len(remaining), batch_size):
            batch = remaining[i : i + batch_size]
            tasks = [
                process_post(
                    sem, upload_sem, tikwm_sem, session, clean_user, post, drive_folder, cookies_file, tmp_root
                )
                for post in batch
            ]
            results = await asyncio.gather(*tasks)
            newly_done = [vid for vid in results if vid is not None]
            done_count += len(batch)

            if newly_done:
                seen.update(newly_done)
                history[clean_user] = sorted(seen)

            elapsed = max(time.time() - start_ts, 1.0)
            rate = done_count / elapsed
            eta_sec = int((total_pending - done_count) / rate) if rate > 0 else 0
            print(f"[PROGRESS] @{clean_user}: {done_count}/{total_pending} (~{eta_sec}s left)")
            await save_history(session, drive_folder, history)
    else:
        await save_history(session, drive_folder, history)


async def main() -> None:
    if not GAS_URL:
        raise SystemExit("[ERROR] GDRIVE_GAS_URL secret is not set!")

    config = load_config()
    if config.get("paused"):
        print("[INFO] Sync is currently PAUSED in accounts.json. Exiting.")
        return

    accounts: list[str] = config.get("accounts") or []
    drive_folder: str = config.get("drive_folder") or "TikTokSync"
    max_concurrent: int = int(config.get("max_concurrent_downloads") or 80)

    if not accounts:
        print("[INFO] No TikTok accounts configured in accounts.json. Exiting.")
        return

    with tempfile.TemporaryDirectory() as tmp:
        tmp_root = Path(tmp)
        cookies_file: Path | None = None
        if TIKTOK_COOKIES:
            cookies_file = tmp_root / "cookies.txt"
            cookies_file.write_text(TIKTOK_COOKIES, encoding="utf-8")

        headers = {"User-Agent": "Mozilla/5.0"}
        async with aiohttp.ClientSession(headers=headers) as session:
            history = await load_history(session, drive_folder)
            sem = asyncio.Semaphore(max_concurrent)
            upload_sem = asyncio.Semaphore(20)
            tikwm_sem = asyncio.Semaphore(5)

            for username in accounts:
                await sync_account(
                    sem, upload_sem, tikwm_sem, session, username, drive_folder, history, cookies_file, tmp_root
                )

            await save_history(session, drive_folder, history)

        print("\n=== Sync Complete ===")


if __name__ == "__main__":
    asyncio.run(main())
