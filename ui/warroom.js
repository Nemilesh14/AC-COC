(() => {
  const get = id => document.getElementById('cc-' + id);
  if (!get('war')) return;
  const send = (action, value) => window.acCouncilHost.postMessage({ type: 'council', action, value });
  const svgNS = 'http://www.w3.org/2000/svg';
  const status = text => {
    get('status').textContent = text;
    if (get('settings-dialog').open) get('settings-status').textContent = text;
  };
  let run = null,
    warConfig = null,
    memory = null,
    tab = 'team',
    currentRunId = null;
  let images = [],
    village = '',
    includePlayer = false;
  const assets = new Map();
  const layers = {
    defenses: true,
    cc: true,
    traps: true,
    entry: true,
    funnel: true,
    spells: true,
    callouts: true,
    objections: true
  };

  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function svg(tag, attrs, title) {
    const n = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (title) {
      const t = document.createElementNS(svgNS, 'title');
      t.textContent = title;
      n.append(t);
    }
    return n;
  }
  const isWar = scope => scope === ':battle:' || scope === ':village:';
  const last = (kinds, pred = () => true) => run?.events.findLast(e => kinds.includes(e.kind) && pred(e))?.data;

  // ---------- attachments ----------
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error('Could not read ' + file.name));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(Error(file.name + ' is not an image.'));
        img.onload = () => {
          const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          const url = canvas.toDataURL('image/jpeg', 0.88);
          resolve({ name: file.name, mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function renderChips() {
    const box = get('attachments');
    const chips = images.map((img, i) => {
      const chip = el('span', null, 'cc-chip');
      const thumb = el('img');
      thumb.src = 'data:' + img.mime + ';base64,' + img.data;
      thumb.alt = '';
      const x = el('button', '×');
      x.type = 'button';
      x.title = 'Remove ' + img.name;
      x.setAttribute('aria-label', 'Remove ' + img.name);
      x.onclick = () => {
        images.splice(i, 1);
        renderChips();
      };
      chip.append(thumb, el('span', img.name), x);
      return chip;
    });
    if (village.trim()) {
      const chip = el('span', null, 'cc-chip');
      const x = el('button', '×');
      x.type = 'button';
      x.setAttribute('aria-label', 'Remove village data');
      x.onclick = () => {
        village = '';
        get('village-text').value = '';
        renderChips();
      };
      chip.append(el('span', 'Village data · ' + Math.round((village.length / 1024) * 10) / 10 + ' KB'), x);
      chips.push(chip);
    }
    if (includePlayer && memory?.profile?.player)
      chips.push(el('span', 'Player · ' + memory.profile.player.name, 'cc-chip'));
    box.replaceChildren(...chips);
    box.hidden = !chips.length;
  }
  get('attach-input').onchange = async event => {
    try {
      for (const file of [...event.target.files].slice(0, 4 - images.length)) images.push(await shrink(file));
      renderChips();
    } catch (error) {
      status(error.message);
    }
    event.target.value = '';
  };
  get('village-data').onclick = () => {
    get('village-text').value = village;
    get('village-dialog').showModal();
  };
  get('village-save').onclick = () => {
    village = get('village-text').value;
    includePlayer = get('village-player').checked;
    get('village-dialog').close();
    renderChips();
  };

  // ---------- map ----------
  function objectionColor(status) {
    return status === 'fixed'
      ? 'var(--war-green)'
      : status === 'dismissed'
        ? 'var(--war-blue)'
        : status === 'disputed'
          ? 'var(--war-amber)'
          : 'var(--war-red)';
  }
  function objectionState(o) {
    const r = o.resolution || {};
    if (o.status === 'fixed')
      return 'Fixed: ' + (r.change || 'plan changed') + ' (' + (r.verified || 'verified by code') + ')';
    if (o.status === 'dismissed')
      return 'Dismissed with evidence: ' + r.evidence + ' (accepted by ' + (r.acceptedBy || 'the team') + ')';
    if (o.status === 'disputed') return 'Dismissal awaiting acceptance: ' + r.evidence;
    return 'Open' + (o.note ? ': ' + o.note : '');
  }
  function renderObjections(items) {
    const box = get('war-objections');
    box.replaceChildren();
    if (!items.length) return;
    box.append(
      el(
        'h4',
        'Objections · ' +
          items.filter(o => o.status === 'fixed' || o.status === 'dismissed').length +
          ' of ' +
          items.length +
          ' resolved'
      )
    );
    for (const o of items) {
      const row = el('div', null, 'cc-objection is-' + o.status);
      const head = el('div', null, 'cc-objection-head');
      head.append(
        el('strong', o.id),
        el('span', (o.by || '').replace(/^critic(\d)?$/, (m, n) => 'Critic' + (n ? ' ' + n : '')) + ' · ' + o.area),
        el('span', o.status, 'cc-objection-status')
      );
      row.append(head, el('p', o.issue), el('p', '→ ' + objectionState(o), 'cc-objection-res'));
      box.append(row);
    }
  }
  function threatColor(t) {
    return t === 'high' ? 'var(--war-red)' : t === 'medium' ? 'var(--war-amber)' : 'var(--war-blue)';
  }
  function renderLayers() {
    const box = get('war-layers');
    if (box.childElementCount) return;
    for (const [key, label] of Object.entries({
      defenses: 'Defenses',
      cc: 'Clan Castle',
      traps: 'Trap zones',
      entry: 'Entry',
      funnel: 'Funnel',
      spells: 'Spells',
      objections: 'Objections',
      callouts: 'Live calls'
    })) {
      const l = el('label');
      const c = el('input');
      c.type = 'checkbox';
      c.checked = layers[key];
      c.onchange = () => {
        layers[key] = c.checked;
        renderMap();
      };
      l.append(c, ' ' + label);
      box.append(l);
    }
  }
  function renderMap() {
    renderLayers();
    const overlay = get('war-svg');
    overlay.replaceChildren();
    const defs = svg('defs', {});
    const marker = svg('marker', {
      id: 'cc-arrow',
      viewBox: '0 0 10 10',
      refX: 5,
      refY: 5,
      markerWidth: 4,
      markerHeight: 4,
      orient: 'auto-start-reverse'
    });
    marker.append(svg('path', { d: 'M0 0 10 5 0 10Z', fill: 'var(--war-green)' }));
    defs.append(marker);
    overlay.append(defs);
    const blueprint = last(['blueprint']);
    const scout = blueprint
      ? { defenses: blueprint.defenses, clanCastle: blueprint.clanCastle }
      : last(['scout'])?.value || {};
    const plan = blueprint?.plan || last(['revision', 'proposal'], e => e.data.agent === 'tactician')?.value || {};
    const traps =
      blueprint?.trapZones || run.events.filter(e => e.kind === 'critique').flatMap(e => e.data.value?.trapZones || []);
    const callouts = run.events.filter(e => e.kind === 'callout' && e.data.value?.x != null).map(e => e.data.value);
    const label = (x, y, text, color) => {
      const t = svg('text', { x: Math.min(97, x + 1.6), y: y - 1.2, fill: color, class: 'cc-war-label' });
      t.textContent = text;
      overlay.append(t);
    };
    if (layers.traps)
      for (const z of traps)
        overlay.append(
          svg(
            'circle',
            { cx: z.x, cy: z.y, r: Math.min(20, Math.max(2, Number(z.r) || 4)), class: 'cc-war-trap' },
            'Trap zone: ' + (z.note || '')
          )
        );
    if (layers.cc && scout.clanCastle)
      overlay.append(
        svg(
          'circle',
          {
            cx: scout.clanCastle.x,
            cy: scout.clanCastle.y,
            r: Math.min(30, Math.max(4, Number(scout.clanCastle.radius) || 12)),
            class: 'cc-war-cc'
          },
          'Clan Castle range'
        )
      );
    if (layers.defenses)
      for (const d of scout.defenses || []) {
        overlay.append(
          svg(
            'circle',
            { cx: d.x, cy: d.y, r: d.threat === 'high' ? 2.2 : 1.6, fill: threatColor(d.threat), class: 'cc-war-def' },
            d.type + (d.level ? ' L' + d.level : '') + ' · ' + (d.threat || '') + ' threat'
          )
        );
        if (d.threat === 'high') label(d.x, d.y, d.type, threatColor(d.threat));
      }
    if (layers.funnel && plan.funnel?.length) {
      overlay.append(
        svg('polyline', { points: plan.funnel.map(f => f.x + ',' + f.y).join(' '), class: 'cc-war-funnel' })
      );
      for (const f of plan.funnel) {
        overlay.append(svg('circle', { cx: f.x, cy: f.y, r: 1.4, class: 'cc-war-funnel-dot' }, f.note || 'Funnel'));
      }
    }
    if (layers.entry && plan.entry) {
      const { x, y } = plan.entry;
      const cx = 50,
        cy = 50,
        dx = cx - x,
        dy = cy - y,
        len = Math.hypot(dx, dy) || 1;
      const sx = Math.max(1, Math.min(99, x - (dx / len) * 14)),
        sy = Math.max(1, Math.min(99, y - (dy / len) * 14));
      overlay.append(
        svg(
          'line',
          { x1: sx, y1: sy, x2: x, y2: y, class: 'cc-war-entry', 'marker-end': 'url(#cc-arrow)' },
          'Entry: ' + (plan.entry.direction || '')
        )
      );
      label(sx, sy, 'Entry', 'var(--war-green)');
    }
    if (layers.spells)
      plan.spells?.forEach((s, i) => {
        overlay.append(
          svg(
            'circle',
            { cx: s.x, cy: s.y, r: 3.2, class: 'cc-war-spell' },
            (s.count || 1) + '× ' + s.spell + (s.timing ? ' — ' + s.timing : '')
          )
        );
        const t = svg('text', { x: s.x, y: s.y + 1.1, class: 'cc-war-spell-text' });
        t.textContent = String(i + 1);
        overlay.append(t);
      });
    if (layers.callouts)
      for (const c of callouts)
        overlay.append(svg('circle', { cx: c.x, cy: c.y, r: 2.6, class: 'cc-war-callout' }, c.call));
    // Objections and their resolutions, on the map together.
    const objections = blueprint?.objections || last(['objections'])?.items || [];
    if (layers.objections)
      for (const o of objections) {
        if (o.before && o.status === 'fixed' && layers.entry) {
          const { x, y } = o.before,
            dx = 50 - x,
            dy = 50 - y,
            len = Math.hypot(dx, dy) || 1;
          const sx = Math.max(1, Math.min(99, x - (dx / len) * 14)),
            sy = Math.max(1, Math.min(99, y - (dy / len) * 14));
          overlay.append(
            svg(
              'line',
              { x1: sx, y1: sy, x2: x, y2: y, class: 'cc-war-entry-old' },
              'Entry before ' + o.id + ': ' + (o.before.direction || '')
            )
          );
          label(sx, sy + 3.4, 'Entry before ' + o.id, 'var(--cc-muted)');
        }
        const at = o.x != null ? o : o.before;
        if (!at) continue;
        overlay.append(
          svg(
            'circle',
            { cx: at.x, cy: at.y, r: 3.6, class: 'cc-war-objection is-' + o.status },
            o.id + ' · ' + o.issue + ' — ' + objectionState(o)
          )
        );
        // Below the ring, so it does not collide with the defense label at the same spot.
        const tag = svg('text', {
          x: at.x,
          y: Math.min(98, at.y + 7),
          fill: objectionColor(o.status),
          class: 'cc-war-label',
          'text-anchor': 'middle'
        });
        tag.textContent =
          o.id +
          (o.status === 'fixed'
            ? ' fixed'
            : o.status === 'dismissed'
              ? ' dismissed'
              : o.status === 'disputed'
                ? ' disputed'
                : ' open');
        overlay.append(tag);
      }
    renderObjections(objections);
    const img = get('war-img');
    const asset = assets.get(run.id + ':0');
    const hasImage = run.config?.images > 0;
    img.hidden = !asset;
    get('war-noimg').hidden = hasImage;
    get('war-map').classList.toggle('cc-war-grid', !hasImage);
    if (asset && img.dataset.key !== run.id) {
      img.src = 'data:' + asset.mime + ';base64,' + asset.data;
      img.dataset.key = run.id;
    }
    if (hasImage && !assets.has(run.id + ':0') && !assets.has(run.id + ':pending')) {
      assets.set(run.id + ':pending', true);
      send('warAsset', { id: run.id, idx: 0 });
    }
  }

  // ---------- timeline ----------
  function renderTimeline() {
    const box = get('war-timeline');
    box.replaceChildren();
    const sched = last(['schedule']) || last(['revision', 'proposal'], e => e.data.agent === 'economy')?.value;
    const guard = last(['guardrail']) || {};
    if (!sched?.items?.length) {
      box.append(
        el(
          'p',
          run.config?.kind === 'battle'
            ? 'Upgrade timelines come from Village runs. Switch to War Room · Village.'
            : 'Waiting for the Economy agent…',
          'cc-empty'
        )
      );
      renderAccount(box);
      return;
    }
    const windows = sched.windows || guard.windows || [];
    const busy = sched.busy || [];
    const bad = new Set((sched.violations || guard.violations || []).map(v => v.item));
    const horizon =
      Math.max(
        72,
        ...sched.items.map(i => i.startHours + i.durationHours),
        ...windows.map(w => w.end),
        ...busy.map(b => b.remainingHours)
      ) * 1.04;
    const pct = h => ((Math.max(0, h) / horizon) * 100).toFixed(2) + '%';
    const axis = el('div', null, 'cc-tl-axis');
    const step = horizon > 24 * 10 ? 48 : 24;
    for (let h = 0; h < horizon; h += step) {
      const tick = el('span', h === 0 ? 'Now' : h / 24 + 'd');
      tick.style.left = pct(h);
      axis.append(tick);
    }
    box.append(axis);
    const order = t =>
      t.startsWith('builder') ? Number(t.slice(7)) : ({ lab: 100, pet: 101, blacksmith: 102 }[t] ?? 200);
    const tracks = [...new Set([...busy.map(b => b.track), ...sched.items.map(i => i.track)])].sort(
      (a, b) => order(a) - order(b) || a.localeCompare(b)
    );
    for (const track of tracks) {
      const row = el('div', null, 'cc-tl-row');
      row.append(el('span', laneName(track), 'cc-tl-name'));
      const lane = el('div', null, 'cc-tl-lane');
      for (const w of windows) {
        const s = el('div', null, 'cc-tl-war');
        s.style.left = pct(w.start);
        s.style.width = pct(w.end - w.start);
        s.title = w.label;
        lane.append(s);
      }
      for (const b of busy.filter(b => b.track === track)) {
        const s = el('div', 'busy', 'cc-tl-busy');
        s.style.left = '0';
        s.style.width = pct(b.remainingHours);
        s.title = 'Busy for ' + b.remainingHours + 'h';
        lane.append(s);
      }
      for (const item of sched.items.filter(i => i.track === track)) {
        const bar = el('div', item.target, 'cc-tl-bar cat-' + item.category + (bad.has(item.id) ? ' cc-tl-bad' : ''));
        bar.style.left = pct(item.startHours);
        bar.style.width = 'max(4px,' + pct(item.durationHours) + ')';
        bar.title =
          item.target +
          ' · ' +
          item.category +
          ' · starts in ' +
          item.startHours +
          'h · ' +
          item.durationHours +
          'h' +
          (item.cost ? ' · ' + item.cost : '') +
          (item.reason ? '\n' + item.reason : '') +
          (item.why ? '\nWhen: ' + item.why : '');
        lane.append(bar);
      }
      row.append(lane);
      box.append(row);
    }
    const deferred = sched.deferred || guard.deferred || [];
    if (deferred.length) {
      box.append(el('h4', 'Not scheduled'));
      const ul = el('ul', null, 'cc-tl-notes');
      deferred.forEach(d => ul.append(el('li', d.target + ' — ' + d.reason)));
      box.append(ul);
    }
    const moves = sched.moves || last(['revision'], e => e.data.moves?.length)?.moves || [];
    if (moves.length) {
      box.append(el('h4', 'What moved and why'));
      const ul = el('ul', null, 'cc-tl-notes cc-tl-moves');
      moves.forEach(m => {
        const li = el('li');
        li.append(el('strong', m.target), el('span', ' ' + m.from + ' → ' + m.to), el('small', m.why || ''));
        ul.append(li);
      });
      box.append(ul);
    }
    const legend = el('div', null, 'cc-tl-legend');
    for (const [c, t] of [
      ['hero', 'Hero'],
      ['offense', 'Offense'],
      ['lab', 'Lab'],
      ['defense', 'Defense'],
      ['resource', 'Resource'],
      ['wall', 'Walls']
    ])
      legend.append(el('span', t, 'cat-' + c));
    if (windows.length) legend.append(el('span', 'War window', 'cc-tl-war-key'));
    box.append(legend);
    renderAccount(box);
  }

  // Hero, lab, pet and equipment levels from the Clash of Clans API (Village runs).
  function renderAccount(box) {
    if (run.config?.kind !== 'village') return;
    const a = last(['account']);
    const wrap = el('section', null, 'cc-lvl');
    if (!a) {
      wrap.append(
        el('h4', 'Your account'),
        el(
          'p',
          'Fetch your player in the War journal (Clash of Clans API) and Village plans will use your real hero, lab, pet and equipment levels.',
          'cc-hint'
        )
      );
      box.append(wrap);
      return;
    }
    const head = el('div', null, 'cc-lvl-title');
    head.append(
      el('h4', 'Your account · ' + a.name + ' · TH' + a.townHall),
      el('span', 'From the Clash of Clans API', 'cc-hint')
    );
    const meter = x => {
      const row = el('div', null, 'cc-lvl-row' + (x.left ? '' : ' max'));
      const bar = el('div', null, 'cc-lvl-bar');
      const fill = el('span');
      fill.style.width = x.pct + '%';
      bar.append(fill);
      row.append(el('span', x.name, 'cc-lvl-name'), bar, el('span', x.level + '/' + x.maxLevel, 'cc-lvl-num'));
      return row;
    };
    const col = (title, items, note) => {
      const c = el('div', null, 'cc-lvl-col');
      c.append(el('h5', title));
      if (note) c.append(el('p', note, 'cc-hint'));
      items.forEach(x => c.append(meter(x)));
      if (!items.length) c.append(el('p', 'Nothing to show.', 'cc-hint'));
      return c;
    };
    const grid = el('div', null, 'cc-lvl-grid');
    grid.append(
      col('Heroes', a.heroes),
      col('Laboratory', a.lab.slice(0, 8), a.lab.length + ' troops and spells below max · ' + a.labMaxed + ' maxed'),
      col('Pets & equipment', [...a.pets, ...a.equipment.slice(0, 6)])
    );
    wrap.append(
      head,
      grid,
      el(
        'p',
        "Maximums are the API's maximum level for each item. The API has no buildings, builder timers or resources, so builders come from your data export or notes.",
        'cc-hint'
      )
    );
    box.append(wrap);
  }

  function laneName(track) {
    return String(track)
      .replace(/^builder(\d+)$/, 'Builder $1')
      .replace(/^lab$/, 'Laboratory')
      .replace(/^pet$/, 'Pet House')
      .replace(/^blacksmith$/, 'Blacksmith');
  }

  // ---------- teamwork: who objected, what changed, what code checked, who decided ----------
  const who = agent =>
    ({ scout: 'Scout', tactician: 'Tactician', critic: 'Critic', critic2: 'Critic 2', critic3: 'Critic 3', critic4: 'Critic 4',
       economy: 'Economy', reviewer: 'Chief Reviewer', scheduler: 'Scheduler (code)', player: 'You', system: 'War Room' })[agent] || agent || 'War Room';
  const planAreas = { entry: 'entry', funnel: 'funnel', spells: 'spells', army: 'army', heroes: 'heroes', steps: 'timing' };
  function changedAreas(a, b) {
    if (!a || !b) return [];
    if (a.items || b.items) {
      const key = s => JSON.stringify((s.items || []).map(i => [i.target, i.track, i.startHours]));
      return key(a) === key(b) ? [] : ['schedule'];
    }
    return Object.entries(planAreas).filter(([f]) => JSON.stringify(a[f] ?? null) !== JSON.stringify(b[f] ?? null)).map(([, n]) => n);
  }
  function teamStory() {
    const steps = [];
    let lastPlan = null;
    const seen = {};
    for (const e of run.events) {
      const d = e.data || {};
      const short = t => (t.length > 170 ? t.slice(0, 167).trimEnd() + '…' : t);
      const add = (actor, type, text, detail) => steps.push({ actor, type, text: short(String(text || '')), detail: short(String(detail || '')) });
      if (e.kind === 'question') add('War Room', 'ask', d.headline);
      else if (e.kind === 'answer') add('You', 'human', d.headline);
      else if (e.kind === 'override') add('You', 'human', 'Commander override: ' + d.text, d.war ? 'Code moved the war window.' : '');
      else if (e.kind === 'scout') add(who(d.agent), 'agent', d.headline, d.value?.defenses ? (d.value.defenses.length + ' defenses mapped') : '');
      else if (e.kind === 'proposal') { add(who(d.agent), 'agent', 'Proposed: ' + d.headline); lastPlan = d.value; }
      else if (e.kind === 'critique') {
        const issues = d.value?.issues || [], high = issues.filter(i => i?.severity === 'high');
        if (d.value?.approve) add(who(d.agent), 'agree', 'Approved', issues.length ? issues.length + ' minor note(s)' : '');
        else add(who(d.agent), 'object', 'Objected: ' + ((high[0] || issues[0])?.issue || d.headline), high.length + ' high-severity, ' + (issues.length - high.length) + ' other');
      } else if (e.kind === 'revision') {
        const changed = changedAreas(lastPlan, d.value);
        const moved = (d.moves || []).length;
        add(who(d.agent), 'change', d.headline,
          moved ? moved + ' upgrade(s) moved' : changed.length ? 'Changed: ' + changed.join(', ') : 'Nothing changed in the plan');
        lastPlan = d.value;
      } else if (e.kind === 'guardrail') {
        if (d.autoFixed?.length) add('Code', 'code', 'Repaired the army', d.autoFixed.join(' '));
        else {
          const v = d.violations || [], what = d.army ? 'Army check' : 'Schedule check';
          if (v.length) add('Code', 'fail', what + ' failed: ' + v[0].text, v.length > 1 ? '+' + (v.length - 1) + ' more' : '');
          else add('Code', 'pass', what + ' passed', d.army ? d.army.housing + '/' + d.army.capacity + ' housing, ' + d.army.spellSpace + '/' + d.army.spellCapacity + ' spells' : '');
        }
      } else if (e.kind === 'objections') {
        for (const o of d.items || []) {
          const before = seen[o.id];
          seen[o.id] = o.status + '|' + o.note;
          if (!before) add('Ledger', 'object', o.id + ' raised by ' + who(o.by) + ' (' + o.area + '): ' + o.issue);
          else if (before !== seen[o.id]) {
            if (o.status === 'fixed') add('Code', 'pass', o.id + ' fixed and verified', o.resolution?.change || '');
            else if (o.status === 'dismissed') add('Ledger', 'agree', o.id + ' dismissed with evidence, accepted by ' + (o.resolution?.acceptedBy || 'the team'), o.resolution?.evidence || '');
            else if (o.status === 'disputed') add('Tactician', 'change', o.id + ' dismissed with evidence, waiting for acceptance', o.resolution?.evidence || '');
            else add('Code', 'fail', o.id + ' still open', o.note);
          }
        }
      } else if (e.kind === 'verdict') add('Chief Reviewer', d.value?.overruled ? 'fail' : d.value?.approved ? 'decide' : 'object', d.headline);
      else if (e.kind === 'blueprint') add('War Room', 'decide', 'Published the attack blueprint', d.objections?.length ? d.objections.length + ' objection(s) on the map' : '');
      else if (e.kind === 'schedule') add('War Room', 'decide', 'Published the upgrade timeline', (d.items || []).length + ' upgrades placed, ' + (d.deferred || []).length + ' deferred');
      else if (e.kind === 'decision') add(d.mode === 'consensus' ? 'Team consensus' : 'Chief Reviewer', 'decide', d.mode === 'consensus' ? 'Every agent agreed' : 'Final decision recorded', 'Full briefing on the Briefing tab');
      else if (e.kind === 'error') add('Code', 'fail', 'Run stopped: ' + d.message);
      else if (e.kind === 'stopped') add('You', 'human', 'Stopped the run');
    }
    return steps;
  }
  function renderTeamwork() {
    const box = get('war-team');
    box.replaceChildren();
    const cfg = run.config || {};
    const meter = run.events.findLast(e => e.data?.meter)?.data.meter || { calls: 0, tokens: 0 };
    const ledger = last(['blueprint'])?.objections || last(['objections'])?.items || [];
    const count = s => ledger.filter(o => o.status === s).length;
    const guards = run.events.filter(e => e.kind === 'guardrail' && !e.data.autoFixed);
    const failedChecks = guards.filter(e => (e.data.violations || []).length).length;
    const decision = last(['decision']), error = last(['error']);
    const outcome = decision ? (decision.mode === 'consensus' ? 'Agreed by every agent' : 'Approved by the Chief Reviewer')
      : error ? 'Blocked: ' + error.message : run.state === 'running' || run.state === 'paused' ? 'In progress' : run.state;
    if (cfg.scripted) box.append(el('p', 'Scripted demo run: the agents\' outputs were written by hand to show the judging scenarios. The engine, rule checks, objection ledger and scheduler are the real code. No model was called, so tokens are 0 and times are replay times.', 'cc-team-note'));
    const head = el('div', null, 'cc-team-outcome ' + (decision ? 'ok' : error ? 'bad' : ''));
    head.append(el('strong', outcome), el('span', (cfg.reviewer === false ? 'No-judge consensus' : 'Chief Reviewer judges') + ' · ' + (cfg.critics || 1) + ' critic(s) · up to ' + (cfg.rounds || 2) + ' rounds'));
    box.append(head);
    const stats = el('div', null, 'cc-team-stats');
    const stat = (label, value, note) => { const s = el('div'); s.append(el('span', label), el('strong', String(value))); if (note) s.append(el('small', note)); stats.append(s); };
    stat('Model calls', meter.calls);
    stat('Tokens', (meter.tokens || 0).toLocaleString(), meter.tokens ? '' : cfg.scripted ? 'scripted run' : 'not reported');
    stat('Time', meter.elapsedMs != null ? (meter.elapsedMs / 1000).toFixed(1) + ' s' : '—');
    stat('Objections', ledger.length, ledger.length ? count('fixed') + ' fixed · ' + count('dismissed') + ' dismissed · ' + (ledger.length - count('fixed') - count('dismissed')) + ' open' : 'none raised');
    stat('Code checks', guards.length, failedChecks + ' failed, sent back');
    stat('Overrides', run.events.filter(e => e.kind === 'override').length);
    box.append(stats);
    const steps = teamStory();
    const ol = el('ol', null, 'cc-team-story');
    for (const s of steps) {
      const li = el('li', null, 'is-' + s.type);
      li.append(el('span', s.actor, 'cc-team-actor'));
      const body = el('div'); body.append(el('p', s.text)); if (s.detail) body.append(el('small', s.detail));
      li.append(body);
      ol.append(li);
    }
    box.append(el('h4', 'How the team decided'), ol);
    const agents = Object.entries(meter.agents || {});
    if (agents.length) {
      const table = el('table', null, 'cc-team-agents');
      const hr = el('tr');
      for (const t of ['Agent', 'Model', 'Calls', 'Tokens in', 'Tokens out', 'Time', 'Cost']) hr.append(el('th', t));
      const thead = el('thead'); thead.append(hr); table.append(thead);
      const tbody = el('tbody');
      for (const [role, a] of agents) {
        const provider = String(a.seat || '').split('/')[0];
        // Only what was measured: local and CLI runs have no per-token bill; hosted prices are not assumed.
        const cost = cfg.scripted ? 'none (scripted)' : provider === 'ollama' ? 'local, free' : provider.endsWith('-cli') ? 'your CLI plan' : 'billed by provider (tokens shown)';
        const tr = el('tr');
        for (const v of [who(role), a.seat, a.calls, a.input.toLocaleString(), a.output.toLocaleString(), (a.ms / 1000).toFixed(1) + ' s', cost]) tr.append(el('td', String(v)));
        tbody.append(tr);
      }
      table.append(tbody);
      box.append(el('h4', 'Per agent'), table);
    }
    if (cfg.kind === 'battle') {
      const attacks = (memory?.attacks || []).filter(a => a.stars != null);
      const ul = el('ul', null, 'cc-team-results');
      for (const a of attacks.slice(0, 8)) {
        const strategy = (() => { try { return JSON.parse(a.plan).strategy; } catch { return ''; } })();
        ul.append(el('li', new Date(a.created).toLocaleDateString() + ' · ' + a.stars + '★ ' + a.destruction + '% · ' + (strategy || '').slice(0, 90) + (a.notes ? ' — ' + a.notes : ''), a.stars < 2 ? 'cc-bad' : 'cc-good'));
      }
      box.append(el('h4', 'Your recorded attack results'));
      if (attacks.length) box.append(ul, el('p', 'Strategies under 2★ are flagged to the Tactician so they are not repeated.', 'cc-hint'));
      else box.append(el('p', 'No results recorded yet. After the raid, use Record result below the board; results appear here and future plans learn from them.', 'cc-hint'));
    }
  }

  // ---------- briefing ----------
  function list(title, items, fmt) {
    if (!items?.length) return [];
    const ul = el('ul');
    for (const x of items) ul.append(el('li', fmt(x)));
    return [el('h4', title), ul];
  }
  function renderBriefing() {
    const box = get('war-briefing');
    box.replaceChildren();
    const blueprint = last(['blueprint']),
      sched = last(['schedule']);
    const decision = last(['decision']);
    const plan = blueprint?.plan || last(['revision', 'proposal'], e => e.data.agent === 'tactician')?.value;
    const draft = !decision;
    box.append(
      el(
        'p',
        draft
          ? 'Draft — the team is still debating.'
          : decision.mode === 'consensus'
            ? 'Agreed by every agent (no-judge mode).'
            : 'Verified by the Chief Reviewer.',
        'cc-war-badge' + (draft ? '' : ' ok')
      )
    );
    const text = blueprint?.briefing || sched?.briefing || decision?.decision;
    if (text) box.append(el('p', text, 'cc-war-brief'));
    if (plan) {
      box.append(...list('Army', plan.army, a => (a.count ?? '') + ' × ' + a.unit));
      box.append(...list('Heroes', plan.heroes, h => h.hero + ' — ' + h.ability));
      box.append(
        ...list('Spells', plan.spells, s => (s.count || 1) + ' × ' + s.spell + (s.timing ? ' — ' + s.timing : ''))
      );
      box.append(
        ...list('Raid callouts', blueprint?.callouts || plan.steps, s => (s.time ? s.time + '  ' : '') + s.call)
      );
      box.append(...list('Risks', plan.risks, r => r));
    }
    const s = sched || last(['revision', 'proposal'], e => e.data.agent === 'economy')?.value;
    if (s) {
      box.append(
        ...list(
          'Upgrade order',
          [...(s.items || [])].sort((a, b) => a.startHours - b.startHours),
          i =>
            (i.startHours ? 'In ' + i.startHours + 'h' : 'Now') +
            ' · ' +
            laneName(i.track) +
            ' · ' +
            i.target +
            (i.reason ? ' — ' + i.reason : '') +
            (i.why ? ' (' + i.why + ')' : '')
        )
      );
      box.append(...list('Not scheduled', s.deferred, d => d.target + ' — ' + d.reason));
      box.append(...list('Magic items', s.magicItems, m => m.item + ': ' + m.use + (m.reason ? ' — ' + m.reason : '')));
      if (s.lootPlan) box.append(el('h4', 'Loot plan'), el('p', s.lootPlan));
    }
    const calls = run.events.filter(e => e.kind === 'callout').map(e => e.data.value);
    box.append(
      ...list(
        'Live callouts',
        calls.reverse(),
        c => '[' + (c.urgency || 'now') + '] ' + c.call + (c.why ? ' — ' + c.why : '')
      )
    );
  }

  // ---------- guardrails & budget ----------
  function meterRow(label, used, max) {
    const row = el('div', null, 'cc-meter');
    const bar = el('div');
    const fill = el('span');
    fill.style.width = Math.min(100, (used / max) * 100) + '%';
    if (used / max > 0.85) fill.className = 'hot';
    bar.append(fill);
    row.append(el('span', label), bar, el('span', used.toLocaleString() + ' / ' + max.toLocaleString()));
    return row;
  }
  function renderGuard() {
    const box = get('war-guard');
    box.replaceChildren();
    const cfg = run.config || {};
    const meter = run.events.findLast(e => e.data?.meter)?.data.meter || { calls: 0, tokens: 0 };
    box.append(
      el('h4', 'Cost budget'),
      meterRow('Model calls', meter.calls, cfg.budget?.maxCalls || 1),
      meterRow('Tokens', meter.tokens, cfg.budget?.maxTokens || 1)
    );
    box.append(
      el(
        'p',
        (cfg.reviewer === false
          ? 'No-judge mode: ' + ((cfg.critics || 1) + 1) + ' agents must agree.'
          : 'Judge mode: Chief Reviewer verifies.') +
          ' ' +
          (cfg.critics || 1) +
          ' critic(s), up to ' +
          (cfg.rounds || 2) +
          ' debate round(s).',
        'cc-hint'
      )
    );
    const guards = run.events.filter(e => e.kind === 'guardrail');
    if (guards.length) {
      box.append(el('h4', 'Automatic rule checks'));
      guards.forEach((g, i) => {
        const v = g.data.violations || [];
        if (g.data.autoFixed?.length) {
          box.append(el('p', 'Code repaired the army: ' + g.data.autoFixed.join(' '), 'cc-hint'));
          return;
        }
        const a = g.data.army;
        const what = a
          ? 'Army check' +
            (a.capacity
              ? ' (' +
                a.housing +
                '/' +
                a.capacity +
                ' housing, ' +
                a.spellSpace +
                '/' +
                (a.spellCapacity ?? '?') +
                ' spell space; your capacity from ' +
                (a.source || 'TH' + a.townHall) +
                (a.enemyTownHall ? '; enemy base TH' + a.enemyTownHall : '') +
                ')'
              : ' (housing ' + a.housing + ', capacity unknown)')
          : 'Schedule check';
        box.append(
          el(
            'p',
            what + ' ' + (i + 1) + ': ' + (v.length ? v.length + ' violation(s) — sent back for revision' : 'passed'),
            v.length ? 'cc-bad' : 'cc-good'
          )
        );
        const ul = el('ul');
        v.forEach(x => ul.append(el('li', x.text)));
        if (v.length) box.append(ul);
      });
    }
    const checks =
      last(['blueprint'])?.ruleChecks || last(['schedule'])?.ruleChecks || last(['verdict'])?.value?.ruleChecks || [];
    if (checks.length) {
      box.append(el('h4', 'Chief Reviewer rule checks'));
      const ul = el('ul');
      for (const c of checks)
        ul.append(
          el(
            'li',
            (c.ok ? 'Passed · ' : 'Failed · ') + c.rule + (c.note ? ' — ' + c.note : ''),
            c.ok ? 'cc-good' : 'cc-bad'
          )
        );
      box.append(ul);
    }
    const rules = (memory?.rules || []).filter(r => r.enabled);
    if (rules.length) {
      box.append(el('h4', 'Active player rules'));
      const ul = el('ul');
      rules.forEach(r => ul.append(el('li', r.text)));
      box.append(ul);
    }
    const overrides = run.events.filter(e => e.kind === 'override');
    if (overrides.length) {
      box.append(el('h4', 'Commander overrides'));
      const ul = el('ul');
      overrides.forEach(o => ul.append(el('li', o.data.text)));
      box.append(ul);
    }
  }

  function setTab(next) {
    tab = next;
    for (const b of get('war').querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    for (const p of get('war').querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== tab;
    render();
  }
  for (const b of get('war').querySelectorAll('[data-tab]')) b.onclick = () => setTab(b.dataset.tab);

  function render() {
    if (!run) return;
    const active = run.state === 'running' || run.state === 'paused';
    get('war-state').textContent = run.state;
    get('war-state').dataset.state = run.state;
    get('war-mode').textContent =
      (run.config?.kind === 'village' ? 'Village' : 'Battle') +
      (run.config?.reviewer === false ? ' · no-judge' : ' · judged') +
      (run.config?.scripted ? ' · scripted demo' : '');
    get('war-pause').hidden = get('war-stop').hidden = get('war-override-form').hidden = !active;
    get('war-pause').querySelector('span').textContent = run.state === 'paused' ? 'Resume' : 'Pause';
    get('war-pause')
      .querySelector('use')
      .setAttribute('href', run.state === 'paused' ? '#cc-i-play' : '#cc-i-pause');
    get('war-after').hidden = !(run.config?.kind === 'battle' && last(['blueprint']));
    renderQuestion(active);
    if (tab === 'team') renderTeamwork();
    if (tab === 'map') renderMap();
    if (tab === 'timeline') renderTimeline();
    if (tab === 'briefing') renderBriefing();
    if (tab === 'guard') renderGuard();
  }

  let questionKey = '';
  function renderQuestion(active) {
    const form = get('war-question');
    const idx = run.events.findLastIndex(e => e.kind === 'question');
    const q = idx >= 0 && !run.events.slice(idx).some(e => e.kind === 'answer') && active ? run.events[idx].data : null;
    form.hidden = !q;
    if (!q) {
      questionKey = '';
      return;
    }
    const key = run.id + ':' + idx;
    if (key === questionKey) return;
    questionKey = key;
    get('war-question-head').textContent = q.headline || 'The War Room needs an answer';
    get('war-question-text').textContent = q.message || '';
    const fields = get('war-question-fields');
    fields.replaceChildren();
    for (const f of q.fields || []) {
      const l = el('label', f.label);
      const i = el('input');
      i.type = 'number';
      i.name = f.key;
      i.inputMode = 'numeric';
      if (memory?.profile?.[f.key]) i.value = memory.profile[f.key];
      l.append(i);
      fields.append(l);
    }
  }
  get('war-question').onsubmit = event => {
    event.preventDefault();
    const value = {};
    for (const i of get('war-question-fields').querySelectorAll('input'))
      if (i.value.trim()) value[i.name] = Number(i.value);
    send('warAnswer', value);
  };
  get('war-pause').onclick = () => send(run?.state === 'paused' ? 'warResume' : 'warPause');
  get('war-stop').onclick = () => send('warStop');
  get('war-override-form').onsubmit = event => {
    event.preventDefault();
    const value = get('war-override').value.trim();
    if (value) {
      send('warOverride', value);
      get('war-override').value = '';
    }
  };
  get('war-frame').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      send('warCallout', { frame: await shrink(file) });
    } catch (error) {
      status(error.message);
    }
  };
  get('war-outcome').onsubmit = event => {
    event.preventDefault();
    send('warOutcome', {
      stars: Number(get('war-stars').value),
      destruction: Number(get('war-pct').value),
      notes: get('war-notes').value
    });
    status('Result saved. Future plans will learn from it.');
  };

  // ---------- team settings window ----------
  const PROVIDERS = [
    ['ollama', 'Local · Ollama'],
    ['claude-cli', 'Claude Code CLI'],
    ['codex-cli', 'Codex CLI'],
    ['gemini-cli', 'Gemini CLI'],
    ['google', 'Gemini API'],
    ['openai', 'OpenAI API'],
    ['anthropic', 'Anthropic API']
  ];
  const API_MODELS = {
    google: ['gemini-3-pro-preview', 'gemini-2.5-pro', 'gemini-2.5-flash'],
    openai: ['gpt-5.5', 'gpt-5', 'gpt-5-mini'],
    anthropic: ['claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5']
  };
  const SEATS = [
    ['scout', 'Scout', 'Reads screenshots and village data. Pick a vision model.'],
    ['tactician', 'Battle Tactician', 'Plans the attack and live raid calls.'],
    ['critic', 'Critic 1', 'Finds traps, pathing and rule problems.'],
    ['critic2', 'Critic 2', 'Second opinion.'],
    ['critic3', 'Critic 3', 'Third opinion.'],
    ['critic4', 'Critic 4', 'Fourth opinion.'],
    ['economy', 'Upgrade & Economy', 'Plans builders, lab, heroes and loot.'],
    ['reviewer', 'Chief Reviewer', 'Verifies the result and writes the briefing.']
  ];
  let catalog = null,
    draft = null;
  const isCli = p => p.endsWith('-cli');
  function parse(seat) {
    const raw = String(seat || 'ollama/'),
      cut = raw.indexOf('/');
    let model = raw.slice(cut + 1),
      account = '';
    const h = model.lastIndexOf('#');
    if (h >= 0) {
      account = model.slice(h + 1);
      model = model.slice(0, h);
    }
    return { provider: raw.slice(0, cut) || 'ollama', model, account };
  }
  const compose = s =>
    s.provider + '/' + (s.model || 'default') + (isCli(s.provider) && s.account ? '#' + s.account : '');
  function seg(container, value, onPick) {
    for (const b of container.querySelectorAll('button')) {
      b.setAttribute('aria-checked', String(b.dataset.value === value));
      b.onclick = () => {
        for (const o of container.querySelectorAll('button')) o.setAttribute('aria-checked', String(o === b));
        onPick(b.dataset.value);
      };
    }
  }
  // Themed dropdown (replaces native <select> so menus match Studio instead of Windows).
  function dropdown(items, value, label, onChange) {
    const wrap = el('div', null, 'cc-dd');
    const button = el('button', null, 'cc-dd-button');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-label', label);
    const menu = el('div', null, 'cc-dd-menu');
    menu.popover = 'auto';
    menu.setAttribute('role', 'listbox');
    const current = items.find(i => !i.action && i.value === value) || items.find(i => !i.action);
    const face = el('span', current?.label ?? '—', 'cc-dd-face');
    if (current?.warn) button.classList.add('warn');
    button.append(face);
    if (current?.note) button.append(el('small', current.note, 'cc-dd-note' + (current.warn ? ' warn' : '')));
    for (const item of items) {
      const opt = el('button', null, 'cc-dd-item' + (item.action ? ' action' : ''));
      opt.type = 'button';
      opt.setAttribute('role', item.action ? 'menuitem' : 'option');
      if (!item.action) opt.setAttribute('aria-selected', String(item.value === current?.value));
      opt.append(el('span', item.label));
      if (item.note) opt.append(el('small', item.note, item.warn ? 'warn' : ''));
      opt.onclick = () => {
        menu.hidePopover();
        item.action ? item.action() : onChange(item.value);
      };
      menu.append(opt);
    }
    get('settings-dialog').append(menu);
    const place = () => {
      const r = button.getBoundingClientRect(),
        h = Math.min(menu.scrollHeight, 300);
      menu.style.minWidth = r.width + 'px';
      menu.style.maxWidth = innerWidth - 16 + 'px';
      menu.style.left = Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = (innerHeight - r.bottom > h + 12 ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + 'px';
    };
    button.onclick = () => {
      if (!menu.togglePopover()) return;
      place();
      (menu.querySelector('[aria-selected=true]') || menu.firstElementChild)?.focus({ preventScroll: true });
    };
    button.onkeydown = e => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        button.click();
      }
    };
    menu.onkeydown = e => {
      const opts = [...menu.children],
        i = opts.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        opts[Math.min(opts.length - 1, i + 1)]?.focus();
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        opts[Math.max(0, i - 1)]?.focus();
      }
    };
    menu.addEventListener('toggle', e => {
      button.setAttribute('aria-expanded', String(e.newState === 'open'));
      if (e.newState === 'closed' && menu.contains(document.activeElement)) button.focus();
    });
    wrap.append(button);
    wrap.cleanup = () => menu.remove();
    return wrap;
  }
  const staticField = text => el('div', text, 'cc-dd-static');
  let pendingAdd = null,
    waitingLogin = new Set();
  function seatRow(role, title, hint) {
    const seat = parse(draft.seats[role] || (role.startsWith('critic') ? draft.seats.critic : 'ollama/'));
    const row = el('div', null, 'cc-seat-row');
    const top = el('div', null, 'cc-seat-top');
    const name = el('div', null, 'cc-seat-name');
    name.append(el('strong', title), el('span', hint));
    const effortBox = el('div', null, 'cc-seg cc-seg-sm');
    effortBox.setAttribute('role', 'radiogroup');
    effortBox.setAttribute('aria-label', title + ' effort');
    for (const [v, t] of [
      ['low', 'Low'],
      ['medium', 'Med'],
      ['high', 'High']
    ]) {
      const b = el('button', t);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.value = v;
      effortBox.append(b);
    }
    seg(effortBox, draft.effort[role] || 'medium', v => {
      draft.effort[role] = v;
    });
    const effortSlot = el('div', null, 'cc-seat-effort');
    top.append(name, effortSlot);
    const fields = el('div', null, 'cc-seat-fields');
    row.append(top, fields);
    const write = () => {
      draft.seats[role] = compose(seat);
    };
    const render = () => {
      for (const n of fields.children) n.cleanup?.();
      fields.replaceChildren();
      const provider = dropdown(
        PROVIDERS.map(([v, t]) => ({ value: v, label: t })),
        seat.provider,
        title + ' provider',
        v => {
          seat.provider = v;
          seat.model = '';
          seat.account = '';
          render();
        }
      );
      fields.append(provider);
      const cli = catalog?.clis.find(c => c.cli === seat.provider);
      let extra = null;
      if (isCli(seat.provider)) {
        const accounts = cli?.accounts || [];
        if (!seat.account) seat.account = (accounts.find(a => a.signedIn) || accounts[0])?.id || '';
        const chosen = accounts.find(a => a.id === seat.account);
        const items = accounts.map(a => ({
          value: a.id,
          label: a.label,
          note: a.signedIn ? 'Signed in' : 'Not signed in',
          warn: !a.signedIn
        }));
        if (seat.account && !items.some(i => i.value === seat.account))
          items.unshift({ value: seat.account, label: seat.account });
        items.push({
          label: '+ Add another ' + (cli?.label || '') + ' account',
          action: () => {
            pendingAdd = { role, cli: seat.provider, known: accounts.map(a => a.id) };
            send('warAccountAdd', { cli: seat.provider });
          }
        });
        const acct = dropdown(items, seat.account, title + ' account', v => {
          seat.account = v;
          write();
          render();
        });
        acct.querySelector('.cc-dd-button .cc-dd-note')?.remove();
        fields.append(acct);
        const models = (cli?.models || ['default']).map(m => ({
          value: m,
          label: m === 'default' ? 'Default model' : m
        }));
        if (!seat.model) seat.model = 'default';
        if (!models.some(m => m.value === seat.model)) models.unshift({ value: seat.model, label: seat.model });
        fields.append(
          dropdown(models, seat.model, title + ' model', v => {
            seat.model = v;
            write();
          })
        );
        if (!cli) extra = el('span', 'Loading…', 'cc-badge');
        else if (!cli.installed) extra = el('span', 'Not installed', 'cc-badge warn');
        else if (chosen && !chosen.signedIn) {
          const waiting = waitingLogin.has(chosen.id);
          extra = el('button', waiting ? 'Waiting for sign-in…' : 'Sign in', 'cc-signin' + (waiting ? ' waiting' : ''));
          extra.type = 'button';
          extra.onclick = () => {
            waitingLogin.add(chosen.id);
            send('warAccountLogin', chosen.id);
            render();
          };
        } else if (chosen) extra = el('span', '● Ready', 'cc-ready');
      } else if (seat.provider === 'ollama') {
        fields.append(staticField('Runs on this PC'));
        const list = [...(catalog?.ollama || [])];
        if (seat.model && !list.includes(seat.model)) list.unshift(seat.model);
        if (!seat.model) seat.model = list[0] || '';
        fields.append(
          dropdown(
            list.map(m => ({ value: m, label: m })),
            seat.model,
            title + ' model',
            v => {
              seat.model = v;
              write();
            }
          )
        );
        if (catalog && !catalog.ollama?.length) extra = el('span', 'Ollama offline', 'cc-badge warn');
      } else {
        fields.append(staticField('Uses your API key'));
        if (!seat.model || seat.model === 'default') seat.model = (API_MODELS[seat.provider] || [''])[0];
        const known = API_MODELS[seat.provider] || [];
        const items = known.map(m => ({ value: m, label: m }));
        if (seat.model && !known.includes(seat.model)) items.unshift({ value: seat.model, label: seat.model });
        items.push({
          label: 'Custom model name…',
          action: () => {
            seat.editing = true;
            render();
          }
        });
        if (seat.editing) {
          const input = el('input', null, 'cc-dd-input');
          input.value = seat.model;
          input.placeholder = 'Model name';
          input.setAttribute('aria-label', title + ' model name');
          const commit = () => {
            seat.editing = false;
            if (input.value.trim()) seat.model = input.value.trim();
            write();
            render();
          };
          input.onkeydown = e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              seat.editing = false;
              render();
            }
          };
          input.onblur = commit;
          fields.append(input);
          setTimeout(() => input.focus());
        } else
          fields.append(
            dropdown(items, seat.model, title + ' model', v => {
              seat.model = v;
              write();
            })
          );
      }
      if (extra) fields.append(extra);
      else fields.append(el('span'));
      effortSlot.replaceChildren();
      if (seat.provider === 'gemini-cli') effortSlot.append(el('span', 'Effort set by Gemini', 'cc-muted-note'));
      else effortSlot.append(el('span', 'Effort', 'cc-effort-label'), effortBox);
      write();
    };
    render();
    row.cleanup = () => {
      for (const n of fields.children) n.cleanup?.();
    };
    return row;
  }
  function renderSeats() {
    const box = get('team-seats');
    for (const r of box.children) r.cleanup?.();
    box.replaceChildren();
    const critics = draft.critics;
    for (const [role, title, hint] of SEATS) {
      if (role.startsWith('critic') && role !== 'critic' && Number(role.slice(-1)) > critics) continue;
      if (role === 'reviewer' && !draft.reviewer) continue;
      box.append(seatRow(role, title, hint));
    }
  }
  function renderAccounts() {
    const box = get('accounts');
    box.replaceChildren();
    if (!catalog) {
      box.append(el('p', 'Loading accounts…', 'cc-empty'));
      return;
    }
    for (const cli of catalog.clis) {
      const card = el('div', null, 'cc-acct-card');
      const head = el('div', null, 'cc-acct-head');
      const title = el('div');
      title.append(
        el('strong', cli.label),
        el(
          'span',
          cli.installed ? (cli.bundled ? 'Bundled with Studio' : 'Installed on this PC') : 'Not installed',
          'cc-badge' + (cli.installed ? '' : ' warn')
        )
      );
      const add = el('button', '+ Add account', 'cc-ghost');
      add.type = 'button';
      add.onclick = () => send('warAccountAdd', { cli: cli.cli });
      head.append(title, add);
      card.append(head);
      for (const a of cli.accounts) {
        const row = el('div', null, 'cc-acct-row');
        const dot = el('span', null, 'cc-dot' + (a.signedIn ? ' on' : ''));
        const label = el('div', null, 'cc-acct-label');
        label.append(el('span', a.label), el('small', a.signedIn ? 'Signed in' : 'Not signed in'));
        const step = el('div', null, 'cc-stepper');
        const minus = el('button', '−'),
          val = el('span', String(a.maxInstances || 1) + ' at once'),
          plus = el('button', '+');
        minus.type = plus.type = 'button';
        minus.setAttribute('aria-label', 'Fewer instances');
        plus.setAttribute('aria-label', 'More instances');
        minus.onclick = () => send('warAccountUpdate', { id: a.id, maxInstances: (a.maxInstances || 1) - 1 });
        plus.onclick = () => send('warAccountUpdate', { id: a.id, maxInstances: (a.maxInstances || 1) + 1 });
        step.append(minus, val, plus);
        const waiting = !a.signedIn && waitingLogin.has(a.id);
        const login = el(
          'button',
          a.signedIn ? 'Re-sign in' : waiting ? 'Waiting…' : 'Sign in',
          a.signedIn || waiting ? 'cc-ghost' : 'cc-primary'
        );
        login.type = 'button';
        login.disabled = !cli.installed;
        login.onclick = () => {
          waitingLogin.add(a.id);
          send('warAccountLogin', a.id);
          renderAccounts();
        };
        row.append(dot, label, step, login);
        if (!a.id.startsWith('pc-')) {
          const rm = el('button', 'Remove', 'cc-ghost cc-danger');
          rm.type = 'button';
          rm.onclick = () => send('warAccountRemove', a.id);
          row.append(rm);
        }
        card.append(row);
      }
      box.append(card);
    }
    box.append(el('p', 'Sign-in status updates automatically after you finish signing in.', 'cc-sw-intro'));
  }
  const settings = get('settings-dialog');
  let catalogTimer;
  function refreshSettingsData() {
    clearInterval(catalogTimer);
    if (!settings.open) return;
    if (get('pref-team').open || get('pref-accounts').open) {
      if (get('pref-accounts').open) renderAccounts();
      send('warCatalog');
      catalogTimer = setInterval(() => send('warCatalog'), 4000);
    }
  }
  for (const id of ['pref-team', 'pref-accounts']) get(id).addEventListener('toggle', refreshSettingsData);
  get('pref-journal').addEventListener('toggle', () => {
    if (settings.open && get('pref-journal').open) send('warMemory');
  });
  function bindRange(id, fmt, onChange) {
    const r = get(id),
      o = get(id + '-out');
    const sync = () => {
      o.textContent = fmt(Number(r.value));
      r.style.setProperty('--fill', ((r.value - r.min) / (r.max - r.min)) * 100 + '%');
      onChange?.(Number(r.value));
    };
    r.oninput = sync;
    return sync;
  }
  const syncAgents = bindRange(
    'agents',
    v => String(v),
    v => {
      draft.critics = v - 1;
      get('agents-note').textContent =
        '1 planner + ' +
        (v - 1) +
        ' critic' +
        (v > 2 ? 's' : '') +
        (draft.reviewer ? ' · plus the Chief Reviewer' : ' · all must agree');
      renderSeats();
    }
  );
  const syncRounds = bindRange('rounds', v => String(v)),
    syncParallel = bindRange('parallel', v => String(v));
  const syncCalls = bindRange('calls', v => String(v)),
    syncTokens = bindRange('tokens', v => Math.round(v / 1000) + 'k');
  function loadTeamDraft() {
    const c = warConfig;
    for (const id of ['pref-team', 'pref-budget']) get(id).querySelector('.cc-pref-content').inert = !c;
    if (!c) return;
    draft = {
      seats: { ...c.seats },
      effort: { ...(c.effort || {}) },
      critics: c.critics || 1,
      reviewer: c.reviewer !== false,
      reasoning: c.reasoning || 'standard'
    };
    get('agents').value = draft.critics + 1;
    get('rounds').value = c.rounds;
    get('parallel').value = c.parallel || 4;
    get('calls').value = c.budget.maxCalls;
    get('tokens').value = c.budget.maxTokens;
    seg(get('judge-mode'), draft.reviewer ? 'judge' : 'consensus', v => {
      draft.reviewer = v === 'judge';
      syncAgents();
    });
    seg(get('reasoning'), draft.reasoning, v => {
      draft.reasoning = v;
    });
    syncRounds();
    syncParallel();
    syncCalls();
    syncTokens();
    syncAgents();
  }
  function openSettings(section) {
    if (!settings.open) {
      loadTeamDraft();
      settings.querySelectorAll('details[open]').forEach(item => {
        item.open = false;
      });
      get('settings-status').textContent = '';
      settings.showModal();
      settings.querySelector('.cc-pref-scroll').scrollTop = 0;
    }
    if (section) {
      const item = get('pref-' + section);
      item.open = true;
      item.querySelector('summary').focus({ preventScroll: true });
      item.scrollIntoView({ block: 'start' });
    }
  }
  function openTeam() {
    openSettings('team');
  }
  let catalogKey = '';
  settings.addEventListener('close', () => {
    if (settings.open) return;
    clearInterval(catalogTimer);
    pendingAdd = null;
    draft = null;
    for (const row of get('team-seats').children) row.cleanup?.();
  });
  get('team-form').onsubmit = event => {
    event.preventDefault();
    if (!draft) return;
    const missing = Object.entries(draft.seats).find(([role, seat]) => {
      const p = parse(seat);
      return !p.model || (isCli(p.provider) && !p.account);
    });
    if (missing) {
      get('settings-status').textContent =
        'Choose a model' + (isCli(parse(missing[1]).provider) ? ' and account' : '') + ' for ' + missing[0] + '.';
      return;
    }
    send('warSettings', {
      seats: draft.seats,
      effort: draft.effort,
      critics: draft.critics,
      rounds: +get('rounds').value,
      parallel: +get('parallel').value,
      reviewer: draft.reviewer,
      reasoning: draft.reasoning,
      budget: { maxCalls: +get('calls').value, maxTokens: +get('tokens').value }
    });
  };
  get('team-button').onclick = () => {
    const scope = document.getElementById('council').dataset.scope;
    if (scope === 'battle' || scope === 'village') openTeam();
    else send('configure');
  };

  // ---------- memory dialog ----------
  function renderMemory() {
    if (!memory) return;
    const rules = get('rules');
    rules.replaceChildren();
    memory.rules.forEach((r, i) => {
      const row = el('div', null, 'cc-rule');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = r.enabled;
      box.setAttribute('aria-label', 'Enable rule');
      box.onchange = () => {
        memory.rules[i].enabled = box.checked;
        send('warRemember', { key: 'rules', value: memory.rules });
      };
      const del = el('button', 'Remove');
      del.type = 'button';
      del.onclick = () => {
        memory.rules.splice(i, 1);
        send('warRemember', { key: 'rules', value: memory.rules });
      };
      row.append(box, el('span', r.text), el('small', r.kind === 'text' ? 'agents' : 'auto-checked'), del);
      rules.append(row);
    });
    if (memory.war.nextWar) {
      const d = new Date(memory.war.nextWar);
      get('war-next').value = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    }
    get('war-cwl').checked = !!memory.war.cwl;
    get('clan-tag').value = memory.profile?.clanTag || '';
    get('war-source').textContent =
      memory.war.source === 'coc-api'
        ? 'From the Clash of Clans API: ' +
          (memory.war.cwl ? 'Clan War League' : 'war') +
          (memory.war.opponent ? ' vs ' + memory.war.opponent : '') +
          ', ' +
          new Date(memory.war.nextWar).toLocaleString() +
          ' to ' +
          new Date(memory.war.endTime).toLocaleString() +
          ' · synced ' +
          new Date(memory.war.fetched).toLocaleTimeString()
        : 'Village plans refresh this from the Clash of Clans API when a coc token and clan tag are set.';
    const p = memory.profile || {};
    get('player-tag').value = p.playerTag || '';
    get('profile-th').value = p.townHall || '';
    get('profile-notes').value = p.notes || '';
    get('profile-army').value = p.armyCapacity || '';
    get('profile-spells').value = p.spellCapacity || '';
    get('player-summary').textContent = p.player
      ? p.player.name +
        ' · TH' +
        p.player.townHall +
        ' · heroes ' +
        p.player.heroes.map(h => h.name + ' ' + h.level).join(', ') +
        ' · fetched ' +
        (p.fetched || '').slice(0, 16).replace('T', ' ')
      : '';
    const attacks = get('attacks');
    attacks.replaceChildren();
    if (!memory.attacks.length) attacks.append(el('p', 'No attacks planned yet.', 'cc-empty'));
    for (const a of memory.attacks) {
      const strategy = (() => {
        try {
          return JSON.parse(a.plan).strategy;
        } catch {
          return '';
        }
      })();
      attacks.append(
        el(
          'div',
          new Date(a.created).toLocaleDateString() +
            ' · ' +
            (a.stars == null
              ? 'result not recorded'
              : a.stars + (a.stars === 1 ? ' star · ' : ' stars · ') + a.destruction + '%') +
            ' · ' +
            (strategy || '').slice(0, 120) +
            (a.notes ? ' — ' + a.notes : ''),
          'cc-attack' + (a.stars != null && a.stars < 2 ? ' cc-bad' : '')
        )
      );
    }
    renderChips();
  }
  function openMemory() {
    openSettings('journal');
  }
  get('rail-memory').onclick = openMemory;
  get('rule-form').onsubmit = event => {
    event.preventDefault();
    const t = get('rule-text').value.trim();
    if (!t || !memory) return;
    memory.rules.push({ id: 'r' + Date.now(), kind: 'text', text: t, enabled: true });
    get('rule-text').value = '';
    send('warRemember', { key: 'rules', value: memory.rules });
  };
  get('war-form').onsubmit = event => {
    event.preventDefault();
    const v = get('war-next').value;
    send('warRemember', {
      key: 'war',
      value: {
        nextWar: v ? new Date(v).toISOString() : '',
        cwl: get('war-cwl').checked,
        days: get('war-cwl').checked ? 7 : 2
      }
    });
    status('War schedule saved.');
  };
  get('profile-form').onsubmit = event => {
    event.preventDefault();
    send('warRemember', {
      key: 'profile',
      value: {
        ...(memory?.profile || {}),
        playerTag: get('player-tag').value.trim(),
        townHall: Number(get('profile-th').value) || null,
        armyCapacity: Number(get('profile-army').value) || null,
        spellCapacity: Number(get('profile-spells').value) || null,
        notes: get('profile-notes').value
      }
    });
    status('Profile saved.');
  };
  get('war-sync').onclick = () => {
    const tag = get('clan-tag').value.trim();
    send('warSync', tag);
    status('Reading the current war from the Clash of Clans API…');
  };
  get('player-fetch').onclick = () => {
    const tag = get('player-tag').value.trim();
    if (tag) send('warPlayer', tag);
  };

  window.addEventListener('message', ({ data: m }) => {
    if (m.type === 'councilState') {
      const warScope = isWar(m.scope);
      get('team-button').querySelector('span').textContent = warScope
        ? 'War Room team'
        : Object.values(m.config.seats).every(x => x.startsWith('ollama/'))
          ? 'Local council'
          : 'Council models';
      document
        .querySelector('#cc-welcome .cc-mark use')
        ?.setAttribute(
          'href',
          m.scope === ':battle:' ? '#cc-i-sword' : m.scope === ':village:' ? '#cc-i-castle' : '#cc-i-code'
        );
      warConfig = m.warConfig || warConfig;
      if (settings.open && !draft && warConfig) loadTeamDraft();
      const war = isWar(m.scope) && m.run;
      get('war').hidden = !war;
      if (!war) {
        run = null;
        return;
      }
      const previous = run;
      run = m.run;
      if (
        previous?.id === run.id &&
        run.events.length > previous.events.length &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        const arrived = run.events.slice(previous.events.length);
        if (arrived.some(event => ['callout', 'blueprint', 'decision', 'schedule'].includes(event.kind))) {
          get('war')
            .querySelector('.cc-board-title svg')
            .animate(
              [
                { transform: 'scale(1)' },
                { transform: 'rotate(-7deg) scale(1.18)' },
                { transform: 'rotate(2deg) scale(1.04)' },
                { transform: 'none' }
              ],
              { duration: 420, easing: 'ease-out' }
            );
        }
      }
      if (run.id !== currentRunId) {
        currentRunId = run.id;
        setTab('team');
      } else render();
      if (!memory) send('warMemory');
    }
    if (m.type === 'warCatalog') {
      const key = JSON.stringify(m.catalog);
      if (key === catalogKey) return;
      catalogKey = key;
      catalog = m.catalog;
      for (const c of catalog.clis) for (const a of c.accounts) if (a.signedIn) waitingLogin.delete(a.id);
      if (pendingAdd) {
        const added = catalog.clis
          .find(c => c.cli === pendingAdd.cli)
          ?.accounts.find(a => !pendingAdd.known.includes(a.id));
        if (added) {
          const p = parse(draft.seats[pendingAdd.role]);
          p.account = added.id;
          draft.seats[pendingAdd.role] = compose(p);
          pendingAdd = null;
        }
      }
      if (settings.open && draft) renderSeats();
      if (settings.open && get('pref-accounts').open) renderAccounts();
    }
    if (m.type === 'warAsset' && m.asset) {
      assets.set(m.id + ':' + m.idx, m.asset);
      if (run?.id === m.id) render();
    }
    if (m.type === 'warMemory') {
      memory = m.memory;
      renderMemory();
      if (run) render();
    }
    if (m.type === 'councilStarted') {
      images = [];
      village = '';
      includePlayer = false;
      get('village-text').value = '';
      renderChips();
    }
  });
  window.ccWar = {
    liveBriefing: () => last(['blueprint'])?.briefing || '',
    profile: () => memory?.profile || {},
    attachments: () => ({ images, village, notes: '', player: includePlayer ? memory?.profile?.player || null : null }),
    openSettings,
    openTeam,
    openMemory
  };
})();
