export async function onRequestGet(context) {
  const gasUrl = (context.env.GDRIVE_GAS_URL || "").trim();
  const secret = (context.env.GDRIVE_GAS_SECRET || "tiktok-sync-secret").trim();

  if (!gasUrl) {
    return new Response(JSON.stringify({ ok: false, error: "GDRIVE_GAS_URL not configured" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const res = await fetch(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret,
        action: "get_history",
        drive_folder: "TikTokSync",
      }),
      redirect: "follow",
    });

    const data = await res.json();
    if (!data.ok || !data.history) {
      return new Response(JSON.stringify({ ok: false, error: data.error || "Bad history" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const history = data.history;
    const totals = history.__totals__ || {};
    const counts = {};
    for (const [k, v] of Object.entries(history)) {
      if (k.startsWith("__")) continue;
      if (Array.isArray(v)) counts[k] = v.length;
    }

    return new Response(JSON.stringify({ ok: true, counts, totals }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
}
