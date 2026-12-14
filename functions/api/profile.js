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

  // 1. Fetch TikTok OpenGraph meta tags (returns avatar, name, followers, following, likes)
  try {
    const ogRes = await fetch(`https://www.tiktok.com/@${encodeURIComponent(raw)}`, {
      headers: { "User-Agent": "facebookexternalhit/1.1" },
    });
    if (ogRes.ok) {
      const html = await ogRes.text();
      const titleMatch = html.match(/property="og:title"\s+content="([^"]+)"/i);
      const imgMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
      const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);

      if (descMatch) {
        const desc = descMatch[1].replace(/&amp;/g, "&");
        const fMatch = desc.match(/([\d.,]+[kKmMbB]?)\s+Followers/i);
        const gMatch = desc.match(/([\d.,]+[kKmMbB]?)\s+Following/i);
        const lMatch = desc.match(/([\d.,]+[kKmMbB]?)\s+Likes/i);
        const rawTitle = titleMatch ? titleMatch[1].replace(/\s+on TikTok$/i, "") : raw;

        if (fMatch || gMatch || lMatch) {
          profile = {
            ok: true,
            username: raw,
            author_name: rawTitle,
            author_url: `https://www.tiktok.com/@${raw}`,
            avatar: imgMatch ? imgMatch[1].replace(/&amp;/g, "&") : "",
            signature: "",
            verified: false,
            followers: fMatch ? fMatch[1] : null,
            following: gMatch ? gMatch[1] : null,
            likes: lMatch ? lMatch[1] : null,
            videos: null,
          };
        }
      }
    }
  } catch (_) {}

  // 2. Fallback to official TikTok oEmbed if OpenGraph didn't return stats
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
