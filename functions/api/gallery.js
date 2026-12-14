export async function onRequestPost(context) {
  try {
    const body = await context.request.json();
    const gasUrl = (body.gasUrl || "").trim();
    const action = body.action || "";
    const username = body.username || "";
    const driveFolder = body.drive_folder || "TikTokSync";
    const secret = body.secret || "tiktok-sync-secret";

    if (!gasUrl || !gasUrl.startsWith("https://script.google.com/")) {
      return new Response(JSON.stringify({ ok: false, error: "Apps Script URL tidak valid." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const res = await fetch(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret,
        action,
        username,
        drive_folder: driveFolder,
      }),
      redirect: "follow",
    });

    const text = await res.text();
    return new Response(text, {
      status: res.ok ? 200 : res.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
