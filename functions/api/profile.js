export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const raw = (url.searchParams.get("username") || "").trim().replace(/^@/, "");

  if (!raw) {
    return new Response(JSON.stringify({ ok: false, error: "Username kosong" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/@${raw}`)}`;
    const res = await fetch(oembedUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    const data = await res.json();

    if (!res.ok || data.code === 400 || !data.author_name) {
      return new Response(
        JSON.stringify({ ok: false, error: `Akun @${raw} tidak ditemukan di TikTok.` }),
        { status: 404, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        ok: true,
        username: data.embed_product_id || raw,
        author_name: data.author_name,
        author_url: data.author_url,
        html: data.html,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: `Gagal cek profil: ${err.message}` }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
