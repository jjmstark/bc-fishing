// Turns DFO's tables and notices into "does this apply here?". When wording is unclear it answers 'part', never 'no'.
const Rules = (() => {
  // DFO puts offshore areas on the page of their inshore neighbour
  const page = a => a === 121 ? 121 : a === 130 || a === 142 ? 2 : a > 100 ? a - 100 : a === 22 ? 21 : a;

  // yes = applies, part = applies to a described piece or is unclear, no = somewhere else
  function applies(text, label, area, places = {}) {
    const t = (text || '').replace(/\s+/g, ' ').trim();
    if (!t || /^coast ?wide$/i.test(t)) return 'yes';
    const [, sub] = label.split('-').map(Number);
    let rest = t, hit = false, other = false;
    const take = (re, fn) => { rest = rest.replace(re, (...m) => { if (fn(...m)) hit = true; else other = true; return ' '; }); };
    take(/(\d{1,3})-(\d{1,2})(?:\.\w+)? ?(?:to|through) ?(\d{1,3})-(\d{1,2})(?:\.\w+)?/g, (_, a, b, c, d) => +a === +c ? +a === area && sub >= +b && sub <= +d : (area > +a || (area === +a && sub >= +b)) && (area < +c || (area === +c && sub <= +d)));
    take(/(\d{1,3})-(\d{1,2})(?:\.\w+)?/g, (_, a, b) => +a === area && +b === sub);
    take(/\b(\d{1,3}) ?(?:to|through) ?(\d{1,3})\b/g, (_, a, b) => area >= +a && area <= +b);
    take(/\b(\d{1,3})\b/g, (_, a) => +a === area);
    const words = rest.replace(/\b(sub)?areas?\b|\b(and|to|or)\b|[^a-z]/gi, '');
    if (!words) return hit ? 'yes' : 'no';
    if (hit) return 'part';
    const d = places[t];
    if (d) { const nums = d.match(/\b\d{1,3}-\d{1,2}\b/g); if (nums) return applies(nums.join(', '), label, area) === 'no' ? 'no' : 'part'; }
    return other ? 'no' : 'part';
  }

  // One tidy row whichever table shape DFO uses for that section
  function row(section, c) {
    const n = c.length, r = { species: c[0], where: c[1], size: '', gear: '', limit: '', status: '' };
    if (n >= 6) [, , r.size, r.gear, r.limit, r.status] = c; else if (n === 5) [, , r.gear, r.limit, r.status] = c; else [, , r.gear, r.limit] = c;
    return r;
  }
  function forZone(data, label, area) {
    const p = data.areas[page(area)]; if (!p) return null;
    return { title: p.title.replace(/:? ?Recreational fishing limits, openings and closures( in )?/i, ''), url: p.url, sections: p.sections.map(s => {
      const mark = c => applies(c[1], label, area, s.places);
      return { name: s.name, updated: s.updated,
        limits: s.limits.filter(Array.isArray).map(c => ({ ...row(s.name, c), fit: mark(c) })).filter(r => r.fit !== 'no'),
        extra: s.restrictions.filter(Array.isArray).map(c => ({ species: c[0], where: c[1], type: c[2], text: c[3] || '', fit: mark(c), desc: s.places[c[1]] })).filter(r => r.fit !== 'no'),
        places: Object.entries(s.places).map(([name, d]) => ({ name, d, fit: applies(name, label, area, s.places) })).filter(x => x.fit !== 'no') };
    }) };
  }

  const MON = 'January|February|March|April|May|June|July|August|September|October|November|December';
  function ends(n) { // the last "until/to <date>" in the notice, or null
    const all = [...(n.subject + ' ' + n.text).matchAll(new RegExp(`(?:until|to|and)\\s+(?:23:59\\s+(?:hours\\s+)?)?(?:on\\s+)?((?:${MON}) \\d{1,2},? \\d{4})`, 'gi'))].map(m => new Date(m[1] + ' 23:59')).filter(d => !isNaN(d));
    return all.length ? new Date(Math.max(...all)) : null;
  }
  // here = names this area; wide = whole coast; unsure = DFO's wording doesn't say; river = fresh water; other = elsewhere
  function noticeFit(n, area) {
    if (n.named.length) return n.named.includes(area) || (n.coastwide && /all areas|coast[- ]?wide/i.test(n.subject)) ? 'here' : 'other';
    if (/\bregion \d|\brivers?\b|non-tidal/i.test(n.subject)) return 'river';
    if (n.coastwide) return 'wide';
    if (/^commercial/i.test(n.subject)) return 'other';
    return n.areas.includes(area) ? 'here' : 'unsure';
  }
  // Newer notice about exactly the same thing: biotoxin summaries, and the numbered Baynes Sound style closures
  function linkSeries(list) {
    const last = {};
    for (const n of list) { // newest first
      const s = n.subject, sec = s.match(/Section (\d+\.\d+[A-Z]?)/i);
      const key = /Marine Biotoxin.*Summary for all Areas/i.test(s) ? 'biotoxin' : sec ? 'sec' + sec[1] : /SHELLI/.test(s) ? 'shelli' : /Rainfall Warning/i.test(s) ? null : null;
      if (key) { if (last[key]) n.replacedBy = last[key]; else last[key] = n.no; }
      const sup = n.text.match(/supersedes (?:fishery notice )?(FN ?\d+)/i);
      if (sup) { const o = list.find(x => x.no === sup[1].replace(' ', '')); if (o) o.replacedBy = n.no; }
      // an emergency closure whose every subarea is named in a newer "now revoked" notice
      if (/Emergency Sanitary Closure/i.test(s) && !/revoked/i.test(s)) { const subs = x => x.split(/PSN|\. /)[0].match(/\d+-\d+/g) || [], mineS = subs(s), r = list.find(x => x.id > n.id && /revoked/i.test(x.subject) && mineS.length && mineS.every(k => subs(x.subject).includes(k))); if (r) n.replacedBy = r.no; }
      const e = ends(n); n.ended = !!e && e < new Date(); n.ends = e;
    }
  }
  // What the newest shellfish toxin summary says about one subarea, in DFO's words
  function biotoxin(list, label, area) {
    const n = list.find(x => /Marine Biotoxin.*Summary for all Areas/i.test(x.subject)); if (!n) return null;
    const parts = n.text.replace(/\s+/g, ' ').split(/(?<=[.:)] )(?=Area \d{1,3} )/);
    const blocks = parts.filter(b => new RegExp(`^Area ${area} `).test(b)); if (!blocks.length) return { n, text: '' };
    const block = blocks.filter(b => /\d-\d/.test(b)).pop() || blocks[blocks.length - 1], clause = block.replace(/^Area \d+ /, '').split(/;|\.(?= )/).map(x => x.trim()).filter(x => /\b(open|closed)\b/i.test(x));
    const mine = clause.filter(x => { const m = x.match(/\d{1,3}-\d{1,2}(?:\.\w+)?(?: to \d{1,3}-\d{1,2})?/g); return m && applies(m.join(', '), label, area) !== 'no'; });
    const rest = clause.filter(x => /balance|all subareas|^closed|^open/i.test(x) && !/\d-\d/.test(x));
    return { n, text: (mine.length ? mine : rest).join('; '), exact: mine.length > 0 };
  }
  return { page, applies, forZone, noticeFit, linkSeries, biotoxin };
})();
