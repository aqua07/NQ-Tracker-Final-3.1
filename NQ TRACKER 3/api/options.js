const TRADIER_TOKEN = process.env.TRADIER_API_KEY || "SJ5hgXkjhlB1ZCllayTT64iAU44o";
const BASE = "https://api.tradier.com/v1";

const HEADERS = {
  "Authorization": `Bearer ${TRADIER_TOKEN}`,
  "Accept": "application/json",
};

async function fetchJSON(url) {
  const res = await fetch(url, { headers: HEADERS });
  const text = await res.text();
  if (!res.ok) throw new Error(`Tradier ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`Bad JSON: ${text.slice(0, 200)}`); }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET");
  res.setHeader("Cache-Control", "no-store");

  try {
    const { exp } = req.query;

    // QQQ spot price
    const quoteData = await fetchJSON(`${BASE}/markets/quotes?symbols=QQQ&greeks=false`);
    const spot = quoteData?.quotes?.quote?.last ?? null;
    if (!spot) throw new Error("No QQQ spot price — check token or market hours");

    // Get expirations
    const expData = await fetchJSON(
      `${BASE}/markets/options/expirations?symbol=QQQ&includeAllRoots=false&strikes=false`
    );
    const allExps = expData?.expirations?.date || [];
    if (!allExps.length) throw new Error("No expirations returned");

    // Fetch nearest 4 expirations or specific one
    const expsToFetch = (exp && exp !== "all") ? [exp] : allExps.slice(0, 4);

    // Fetch chains in parallel
    const chainPromises = expsToFetch.map(e =>
      fetchJSON(`${BASE}/markets/options/chains?symbol=QQQ&expiration=${e}&greeks=true`)
        .then(d => ({ exp: e, options: d?.options?.option || [] }))
        .catch(err => ({ exp: e, options: [], error: err.message }))
    );
    const chains = await Promise.all(chainPromises);

    // Flatten contracts
    let contracts = [];
    for (const chain of chains) {
      for (const opt of chain.options) {
        contracts.push({
          details: {
            strike_price: opt.strike,
            contract_type: opt.option_type === "call" ? "call" : "put",
            expiration_date: chain.exp,
          },
          greeks: {
            delta: opt.greeks?.delta ?? null,
            gamma: opt.greeks?.gamma ?? null,
            theta: opt.greeks?.theta ?? null,
            vega:  opt.greeks?.vega  ?? null,
          },
          open_interest: opt.open_interest ?? 0,
          day: { volume: opt.volume ?? 0 },
          implied_volatility: opt.greeks?.mid_iv ?? null,
        });
      }
    }

    if (contracts.length === 0) {
      throw new Error("Options chain returned 0 contracts. Market may be closed or token invalid.");
    }

    // NQ futures price
    let nqPrice = null;
    const nqSymbols = ["NQM25", "NQU25", "NQZ25"];
    for (const sym of nqSymbols) {
      try {
        const d = await fetchJSON(`${BASE}/markets/quotes?symbols=${sym}&greeks=false`);
        const p = d?.quotes?.quote?.last ?? null;
        if (p && p > 1000) { nqPrice = p; break; }
      } catch (_) {}
    }

    res.status(200).json({
      spot,
      nqPrice,
      contracts,
      expirations: allExps.slice(0, 8),
      debug: {
        contractCount: contracts.length,
        expsLoaded: expsToFetch,
        hasGreeks: contracts[0]?.greeks?.gamma != null,
        sampleStrike: contracts[0]?.details?.strike_price ?? null,
        spotQQQ: spot,
        nqFutures: nqPrice,
      }
    });

  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
