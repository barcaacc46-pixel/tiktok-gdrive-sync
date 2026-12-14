export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const raw = (url.searchParams.get("username") || "").trim().replace(/^@/, "");

  if (!raw) {
    return new Response(JSON.stringify({ ok: false, error: "Username kosong" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  let profile = null;

  // 1. Try TikWM user info for full stats (followers, following, likes, videoCount)
  try {
    const tikwmRes = await fetch(
      `https://www.tikwm.com/api/user/info?unique_id=${encodeURIComponent(raw)}`,
      { headers: { "User-Agent": "Mozilla/5.0" } }
    );
    if (tikwmRes.ok) {
      const json = await tikwmRes.json();
      const user = json?.data?.user;
      const stats = json?.data?.stats;
      if (user && stats) {
        profile = {
          ok: true,
          username: user.uniqueId || raw,
          author_name: user.nickname || raw,
          author_url: `https://www.tiktok.com/@${user.uniqueId || raw}`,
          avatar: user.avatarLarger || user.avatarMedium || "",
          signature: user.signature || "",
          verified: Boolean(user.verified),
          followers: stats.followerCount ?? null,
          following: stats.followingCount ?? null,
          likes: stats.heartCount ?? stats.heart ?? null,
          videos: stats.videoCount ?? null,
        };
      }
    }
  } catch (_) {}

  // 2. Fallback to official TikTok oEmbed if TikWM is rate-limited/challenged
  if (!profile) {
    try {
      const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/@${raw}`)}`;
      const res = await fetch(oembedUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
      const data = await res.json();

      if (!res.ok || data.code === 400 || !data.author_name) {
        return new Response(
          JSON.stringify({ ok: false, error: `Akun @${raw} tidak ditemukan di TikTok.` }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        );
      }

      profile = {
        ok: true,
        username: data.embed_product_id || raw,
        author_name: data.author_name,
        author_url: data.author_url,
        avatar: "",
        signature: "",
        verified: false,
        followers: null,
        following: null,
        likes: null,
        videos: null,
      };
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: `Gagal cek profil: ${err.message}` }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }
  }

  return new Response(JSON.stringify(profile), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
