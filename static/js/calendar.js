const WEEKDAY_LABELS = ['Su','Mo','Tu','We','Th','Fr','Sa'];

const MONTH_LABELS = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function renderCalendarPage() {
  if (!state.calendarEvents) state.calendarEvents = {};
  const label = document.getElementById('cal-page-label');
  if (label) label.textContent = MONTH_LABELS[calPageMonth] + ' ' + calPageYear;

  // Sync view toggle buttons
  document.querySelectorAll('[data-calpage-view]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.calpageView === calPageView);
  });

  const body = document.getElementById('cal-page-body');
  if (!body) return;
  body.innerHTML = calPageView === 'month' ? buildMonthPageHTML() : buildAgendaPageHTML();
  wireCalendarPage(body);
}

function buildMonthPageHTML() {
  const today = new Date();
  const isCurrentMonth = today.getFullYear() === calPageYear && today.getMonth() === calPageMonth;
  const todayDate = today.getDate();
  const firstWeekday = new Date(calPageYear, calPageMonth, 1).getDay();
  const daysInMonth = new Date(calPageYear, calPageMonth + 1, 0).getDate();
  const events = state.calendarEvents || {};

  const MAX_VISIBLE_EVENTS = 3;
  let cells = '';
  for (let i = 0; i < firstWeekday; i++) cells += '<div class="calp-cell calp-cell-empty"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday = isCurrentMonth && d === todayDate;
    const dateKey = calPageYear + '-' + String(calPageMonth + 1).padStart(2,'0') + '-' + String(d).padStart(2,'0');
    const dayEvents = events[dateKey] || [];
    const visibleEvents = dayEvents.slice(0, MAX_VISIBLE_EVENTS);
    const overflowCount = dayEvents.length - visibleEvents.length;
    const overflowTitle = escHtml(dayEvents.slice(MAX_VISIBLE_EVENTS).map(ev => ev.text || ev).join('\n'));
    cells += `
      <div class="calp-cell${isToday ? ' calp-today' : ''}" data-calp-date="${dateKey}">
        <span class="calp-day-num">${d}</span>
        <div class="calp-cell-events">
          ${visibleEvents.map((ev, i) => `<span class="calp-event-pill" data-calp-date="${dateKey}" data-event-idx="${i}">${escHtml(ev.text || ev)}</span>`).join('')}
          ${overflowCount > 0 ? `<span class="calp-event-more" title="${overflowTitle}">+${overflowCount} more</span>` : ''}
        </div>
      </div>`;
  }
  return `
    <div class="calp-weekday-row">${WEEKDAY_LABELS.map(d => `<div class="calp-weekday">${d}</div>`).join('')}</div>
    <div class="calp-grid">${cells}</div>
  `;
}

function buildAgendaPageHTML() {
  const today = new Date();
  today.setHours(0,0,0,0);
  const events = state.calendarEvents || {};
  // Show 60 days from today
  const rows = [];
  for (let i = 0; i < 60; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    const dateKey = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    const dayEvents = events[dateKey] || [];
    const isToday = i === 0;
    const weekday = d.toLocaleDateString([], { weekday: 'long' });
    const monthDay = d.toLocaleDateString([], { month: 'long', day: 'numeric' });
    rows.push(`
      <div class="calp-agenda-row${isToday ? ' calp-agenda-today' : ''}" data-calp-date="${dateKey}">
        <div class="calp-agenda-left">
          <div class="calp-agenda-weekday">${isToday ? 'Today' : weekday}</div>
          <div class="calp-agenda-date">${monthDay}</div>
        </div>
        <div class="calp-agenda-events">
          ${dayEvents.map((ev, i) => `<span class="calp-event-pill" data-calp-date="${dateKey}" data-event-idx="${i}">${escHtml(ev.text || ev)}</span>`).join('')}
          <button class="cal-add-event-btn calp-add-btn" data-calp-date="${dateKey}" title="Add event">+</button>
        </div>
      </div>`);
  }
  return `<div class="calp-agenda-list">${rows.join('')}</div>`;
}

function wireCalendarPage(body) {
  // Month grid cells — click empty area to add event
  body.querySelectorAll('.calp-cell[data-calp-date]').forEach(cell => {
    cell.onclick = (e) => {
      if (e.target.closest('.calp-event-pill')) return;
      calPageAddEvent(cell.dataset.calpDate);
    };
  });
  // Event pills — click to edit/delete
  body.querySelectorAll('.calp-event-pill').forEach(pill => {
    pill.onclick = (e) => {
      e.stopPropagation();
      calPageEditEvent(pill.dataset.calpDate, parseInt(pill.dataset.eventIdx));
    };
  });
  // Agenda + button
  body.querySelectorAll('.calp-add-btn').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); calPageAddEvent(btn.dataset.calpDate); };
  });
}

const REMINDER_OPTIONS = [
  { value: 0,  label: 'On the day' },
  { value: 1,  label: '1 day before' },
  { value: 2,  label: '2 days before' },
  { value: 3,  label: '3 days before' },
  { value: 7,  label: '1 week before' },
  { value: 14, label: '2 weeks before' },
  { value: 30, label: '1 month before' },
];

function promptReminderDays(current) {
  const opts = REMINDER_OPTIONS.map((o, i) => `${i + 1}. ${o.label}${o.value === current ? ' ✓' : ''}`).join('\n');
  const answer = prompt('Reminder:\n\n' + opts + '\n\nEnter a number (1–' + REMINDER_OPTIONS.length + '):', '');
  if (!answer) return null;
  const idx = parseInt(answer.trim()) - 1;
  if (idx < 0 || idx >= REMINDER_OPTIONS.length || isNaN(idx)) return null;
  return REMINDER_OPTIONS[idx].value;
}

function calPageAddEvent(dateKey) {
  const d = new Date(dateKey + 'T00:00:00');
  const label = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const text = prompt('New event — ' + label + ':');
  if (!text || !text.trim()) return;

  const reminderDays = promptReminderDays(state.settings.reminderDays ?? 7);
  if (reminderDays === null) return; // cancelled at reminder step

  if (!state.calendarEvents) state.calendarEvents = {};
  if (!state.calendarEvents[dateKey]) state.calendarEvents[dateKey] = [];
  state.calendarEvents[dateKey].push({ text: text.trim(), reminderDays });
  save();
  renderCalendarPage();
  renderUpcomingEvents();
}

function calPageEditEvent(dateKey, idx) {
  const events = (state.calendarEvents && state.calendarEvents[dateKey]) || [];
  const existing = events[idx];
  if (!existing) return;
  const existingText = existing.text || existing;
  const existingReminder = existing.reminderDays ?? (state.settings.reminderDays ?? 7);

  const d = new Date(dateKey + 'T00:00:00');
  const label = d.toLocaleDateString([], { month: 'long', day: 'numeric' });

  const currentRemLabel = REMINDER_OPTIONS.find(o => o.value === existingReminder)?.label || existingReminder + ' days before';
  const action = prompt(
    'Edit event — ' + label + '\nReminder: ' + currentRemLabel + '\n\n(Clear to delete, or edit text below)',
    existingText
  );
  if (action === null) return; // cancelled
  if (!action.trim()) {
    // Delete
    state.calendarEvents[dateKey].splice(idx, 1);
    if (state.calendarEvents[dateKey].length === 0) delete state.calendarEvents[dateKey];
  } else {
    // Update text; optionally change reminder
    const newReminder = promptReminderDays(existingReminder);
    state.calendarEvents[dateKey][idx] = {
      text: action.trim(),
      reminderDays: newReminder !== null ? newReminder : existingReminder,
    };
  }
  save();
  renderCalendarPage();
  renderUpcomingEvents();
}

function renderUpcomingEvents() {
  const strip = document.getElementById('upcoming-events-strip');
  if (!strip) return;
  if (!state.calendarEvents || Object.keys(state.calendarEvents).length === 0) {
    strip.style.display = 'none'; return;
  }

  const today = new Date();
  today.setHours(0,0,0,0);

  // Collect events whose own reminder window includes today
  const upcoming = [];
  Object.entries(state.calendarEvents).forEach(([dateKey, evs]) => {
    const eventDate = new Date(dateKey + 'T00:00:00');
    if (eventDate < today) return; // past events never shown
    const daysAway = Math.round((eventDate - today) / 86400000);
    evs.forEach(ev => {
      const evText    = ev.text || ev;
      const remDays   = ev.reminderDays ?? (state.settings.reminderDays ?? 7);
      if (daysAway <= remDays) {
        upcoming.push({ dateKey, date: eventDate, daysAway, text: evText });
      }
    });
  });
  upcoming.sort((a, b) => a.date - b.date);

  if (upcoming.length === 0) { strip.style.display = 'none'; return; }

  strip.style.display = '';
  strip.innerHTML = `
    <div class="upcoming-strip-inner">
      <span class="upcoming-strip-label">📅 Upcoming</span>
      ${upcoming.map(ev => {
        const when = ev.daysAway === 0 ? 'Today'
                   : ev.daysAway === 1 ? 'Tomorrow'
                   : 'In ' + ev.daysAway + ' days';
        return `<span class="upcoming-chip" title="${escHtml(ev.dateKey)}">
          <span class="upcoming-when">${when}</span>
          <span class="upcoming-text">${escHtml(ev.text)}</span>
        </span>`;
      }).join('')}
      <button class="upcoming-strip-close" title="Dismiss">✕</button>
    </div>
  `;
  strip.querySelector('.upcoming-strip-close').onclick = () => { strip.style.display = 'none'; };
}

function renderCalendarWidget(w) {
  const el = document.createElement('div');
  el.className = 'folder-card widget-card calendar-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;
  if (!w.viewMonth) { const t = new Date(); w.viewMonth = t.getFullYear() + '-' + (t.getMonth() + 1); }
  const view = w.calView || 'month';

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#F0C419"></span>
      <span class="column-title" style="cursor:default">Calendar</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Switch view" data-toggle-cal-view="${w.id}">${view === 'month' ? '☰' : '▦'}</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="calendar-body" id="cal-body-${w.id}"></div>
  `;

  setTimeout(() => {
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    renderCalendarBody(w);
  }, 0);

  return el;
}

function renderCalendarBody(w) {
  const body = document.getElementById('cal-body-' + w.id);
  if (!body) return;
  const view = w.calView || 'month';
  body.innerHTML = view === 'month' ? buildMonthGridHTML(w) : buildAgendaHTML(w);
  wireCalendarBody(w, body);
}

function buildMonthGridHTML(w) {
  const [yearStr, monthStr] = w.viewMonth.split('-');
  const year = parseInt(yearStr, 10), month = parseInt(monthStr, 10) - 1;

  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;
  const todayDate = today.getDate();

  const firstOfMonth = new Date(year, month, 1);
  const startWeekday = firstOfMonth.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const events = w.events || {};

  let cells = '';
  for (let i = 0; i < startWeekday; i++) cells += `<div class="cal-cell cal-cell-empty"></div>`;
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday = isCurrentMonth && d === todayDate;
    const dateKey = year + '-' + String(month + 1).padStart(2,'0') + '-' + String(d).padStart(2,'0');
    const hasEvents = events[dateKey] && events[dateKey].length > 0;
    cells += `<div class="cal-cell${isToday ? ' cal-today' : ''}${hasEvents ? ' cal-has-events' : ''}" data-cal-date="${dateKey}" data-widget-id="${w.id}">${d}${hasEvents ? '<span class="cal-dot"></span>' : ''}</div>`;
  }

  return `
    <div class="cal-nav">
      <button class="icon-btn" data-cal-nav="prev" data-widget-id="${w.id}">‹</button>
      <span class="cal-month-label">${MONTH_LABELS[month]} ${year}</span>
      <button class="icon-btn" data-cal-nav="next" data-widget-id="${w.id}">›</button>
    </div>
    <div class="cal-weekday-row">
      ${WEEKDAY_LABELS.map(d => `<div class="cal-weekday">${d}</div>`).join('')}
    </div>
    <div class="cal-grid">${cells}</div>
    <button class="cal-today-btn" data-cal-today="${w.id}">Today</button>
  `;
}

function buildAgendaHTML(w) {
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 14; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    days.push(d);
  }
  const events = w.events || {};

  return `
    <div class="cal-agenda-list">
      ${days.map(d => {
        const isToday = d.getTime() === today.getTime();
        const weekday = d.toLocaleDateString([], { weekday: 'short' });
        const monthDay = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
        const dateKey = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
        const dayEvents = events[dateKey] || [];
        return `
          <div class="cal-agenda-row${isToday ? ' cal-agenda-today' : ''}" data-cal-date="${dateKey}" data-widget-id="${w.id}">
            <div class="cal-agenda-left">
              <span class="cal-agenda-weekday">${isToday ? 'Today' : weekday}</span>
              <span class="cal-agenda-date">${monthDay}</span>
            </div>
            <div class="cal-agenda-events">
              ${dayEvents.map((ev, i) => `<span class="cal-event-chip" data-cal-date="${dateKey}" data-event-idx="${i}" data-widget-id="${w.id}">${escHtml(ev)}</span>`).join('')}
              <button class="cal-add-event-btn" data-cal-date="${dateKey}" data-widget-id="${w.id}" title="Add event">+</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function wireCalendarBody(w, body) {
  body.querySelectorAll('[data-cal-nav]').forEach(btn => {
    btn.onclick = () => {
      const [yearStr, monthStr] = w.viewMonth.split('-');
      let year = parseInt(yearStr, 10), month = parseInt(monthStr, 10) - 1;
      month += btn.dataset.calNav === 'prev' ? -1 : 1;
      if (month < 0) { month = 11; year--; }
      if (month > 11) { month = 0; year++; }
      w.viewMonth = year + '-' + (month + 1);
      save();
      renderCalendarBody(w);
    };
  });

  const todayBtn = body.querySelector('[data-cal-today]');
  if (todayBtn) {
    todayBtn.onclick = () => {
      const t = new Date();
      w.viewMonth = t.getFullYear() + '-' + (t.getMonth() + 1);
      save();
      renderCalendarBody(w);
    };
  }

  // Month grid: click a day cell to add an event
  body.querySelectorAll('.cal-cell[data-cal-date]').forEach(cell => {
    cell.style.cursor = 'pointer';
    cell.onclick = () => calAddEvent(w, cell.dataset.calDate);
  });

  // Agenda: + button adds event, chip click edits/deletes
  body.querySelectorAll('.cal-add-event-btn').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); calAddEvent(w, btn.dataset.calDate); };
  });
  body.querySelectorAll('.cal-event-chip').forEach(chip => {
    chip.onclick = (e) => { e.stopPropagation(); calEditEvent(w, chip.dataset.calDate, parseInt(chip.dataset.eventIdx)); };
  });
}

function calAddEvent(w, dateKey) {
  const label = new Date(dateKey + 'T00:00:00').toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  const text = prompt('New event on ' + label + ':');
  if (!text || !text.trim()) return;
  if (!w.events) w.events = {};
  if (!w.events[dateKey]) w.events[dateKey] = [];
  w.events[dateKey].push(text.trim());
  save();
  renderCalendarBody(w);
}

function calEditEvent(w, dateKey, idx) {
  const events = (w.events && w.events[dateKey]) || [];
  const existing = events[idx] || '';
  const label = new Date(dateKey + 'T00:00:00').toLocaleDateString([], { month: 'long', day: 'numeric' });
  const action = prompt(`Event on ${label}:\n"${existing}"\n\nEdit the text below, or clear it to delete:`, existing);
  if (action === null) return; // cancelled
  if (!action.trim()) {
    // Delete
    w.events[dateKey].splice(idx, 1);
    if (w.events[dateKey].length === 0) delete w.events[dateKey];
  } else {
    w.events[dateKey][idx] = action.trim();
  }
  save();
  renderCalendarBody(w);
}

function renderSearchWidget(w) {
  const eng = ENGINES[w.engine] || ENGINES.searx;
  const el = document.createElement('div');
  el.className = 'folder-card widget-card search-widget';
  el.dataset.widgetId = w.id;
  el.draggable = true;
  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:var(--accent)"></span>
      <span class="column-title" style="cursor:default">Search</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="search-widget-body">
      <div class="search-engine-row">
        ${Object.entries(ENGINES).map(([key, e]) =>
          `<button class="eng-btn ${w.engine === key ? 'active' : ''}" data-engine="${key}" data-widget-id="${w.id}" title="${e.label}">${e.icon}</button>`
        ).join('')}
      </div>
      <form class="search-form" onsubmit="doWidgetSearch(event,'${w.id}')">
        <div class="search-input-wrap">
          <input class="search-input" type="text" placeholder="Search ${eng.label}…" id="sinput-${w.id}" autocomplete="off" spellcheck="false" draggable="false">
          <button type="button" class="search-input-clear" id="sinput-clear-${w.id}" tabindex="-1" title="Clear">✕</button>
        </div>
        <button class="search-go" type="submit">${eng.icon}</button>
      </form>
    </div>
  `;
  return el;
}
