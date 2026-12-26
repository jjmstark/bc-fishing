// Live weather, wind and tides. Every answer is kept on the phone so the last one still shows with no signal.
const Feeds = (() => {
  async function get(key, url, maxMin) {
    let old = null; try { old = JSON.parse(localStorage.getItem('f:' + key)); } catch {}
    if (old && old.url === url && Date.now() - old.at < maxMin * 60000) return old;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status);
      const now = { url, at: Date.now(), data: await r.json() };
      try { localStorage.setItem('f:' + key, JSON.stringify(now)); } catch {}
      return now;
    } catch (e) { if (old && old.url === url) return { ...old, stale: true }; throw e; }
  }
  const r2 = x => Math.round(x * 100) / 100, OM = 'https://api.open-meteo.com/v1/forecast?cell_selection=sea&wind_speed_unit=kn&timeformat=unixtime&timezone=America%2FVancouver';
  const inPoly = (g, lat, lon) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(p => { let h = false; const r = p[0]; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > lat) !== (r[j][1] > lat) && lon < (r[j][0] - r[i][0]) * (lat - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) h = !h; return h; });
  return {
    weather: (lat, lon) => get('wx', `${OM}&models=gem_seamless&latitude=${r2(lat)}&longitude=${r2(lon)}&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl&hourly=temperature_2m,weather_code,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset&forecast_days=6`, 15),
    windGrid: pts => get('grid', `${OM}&models=gem_seamless&latitude=${pts.map(p => p[0].toFixed(2))}&longitude=${pts.map(p => p[1].toFixed(2))}&hourly=wind_speed_10m,wind_direction_10m&forecast_hours=48`, 30),
    async marine(lat, lon) { // Environment Canada's official marine forecast for this stretch of water
      const r = await get('marine', 'https://api.weather.gc.ca/collections/marineweather-realtime/items?f=json&limit=300', 20);
      const f = r.data.features.filter(x => /Pacific/.test(x.properties.area?.region?.en || '')).find(x => x.geometry && inPoly(x.geometry, lat, lon));
      if (!f) return null;
      const p = f.properties, half = l => { const n = l.name?.en || ''; return /north of Nanaimo/.test(n) ? lat >= 49.2 : /south of Nanaimo/.test(n) ? lat < 49.2 : true; };
      const locs = (p.regularForecast?.locations || []).filter(half).map(l => ({ name: l.name?.en || p.area.value.en, period: l.weatherCondition?.periodOfCoverage?.en, wind: l.weatherCondition?.wind?.en, sky: l.weatherCondition?.weatherVisibility?.en }));
      const warns = (p.warnings?.locations || []).filter(half).flatMap(l => (l.events || []).filter(e => /effect|continued/i.test(e.status?.en || '')).map(e => ({ name: e.name?.en, where: l.name?.en || p.area.value.en })));
      const later = (p.extendedForecast?.locations || []).filter(half).flatMap(l => (l.weatherCondition?.forecastPeriods || []).map(q => ({ day: q.name?.en || q.name, text: q.value?.en || q.wind?.en || q.text?.en || '' })));
      const waves = (p.waveForecast?.locations || []).filter(half).map(l => l.weatherCondition?.textSummary?.en).filter(Boolean);
      return { area: p.area.value.en, issued: p.lastUpdated, locs, warns, later, waves, at: r.at, stale: r.stale };
    },
    async tide(id) {
      const d = new Date(); d.setHours(0, 0, 0, 0); const iso = x => new Date(x).toISOString().slice(0, 19) + 'Z', b = `https://api-iwls.dfo-mpo.gc.ca/api/v1/stations/${id}/data?`, day = 864e5;
      const [c, h] = await Promise.all([
        get('tc' + id, `${b}time-series-code=wlp&from=${iso(+d)}&to=${iso(+d + 2 * day)}&resolution=FIFTEEN_MINUTES`, 720),
        get('th' + id, `${b}time-series-code=wlp-hilo&from=${iso(+d - day / 2)}&to=${iso(+d + 6 * day)}`, 720)]);
      const map = a => a.map(p => ({ t: +new Date(p.eventDate), v: p.value }));
      const hl = map(h.data); hl.forEach((p, i) => { const n = hl[i + 1] || hl[i - 1]; p.high = n ? p.v > n.v : null; });
      return { curve: map(c.data), hilo: hl, stale: c.stale || h.stale };
    }
  };
})();
