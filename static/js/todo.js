function renderTodoWidget(w) {
  if (!w.todos) w.todos = [];
  const el = document.createElement('div');
  el.className = 'folder-card widget-card todo-widget';
  el.dataset.widgetId = w.id;
  el.draggable = false;

  const done  = w.todos.filter(t => t.done).length;
  const total = w.todos.length;

  el.innerHTML = `
    <div class="folder-header widget-header">
      <span class="col-dot" style="background:#A371F7"></span>
      <span class="column-title" style="cursor:default">To Do</span>
      <span class="col-count">${total > 0 ? done + '/' + total : ''}</span>
      <div class="col-actions" style="opacity:1">
        <button class="icon-btn" title="Clear completed" data-todo-clear="${w.id}">✓✕</button>
        <button class="icon-btn danger" title="Remove widget" data-del-widget="${w.id}">✕</button>
      </div>
    </div>
    <div class="todo-body" id="todo-body-${w.id}">
      <ul class="todo-list" id="todo-list-${w.id}">
        ${buildTodoListHTML(w)}
      </ul>
      <form class="todo-add-form" id="todo-form-${w.id}" autocomplete="off">
        <input class="todo-input" id="todo-input-${w.id}" type="text"
          placeholder="Add a task…" draggable="false" autocomplete="off" spellcheck="false">
        <button class="todo-add-btn" type="submit" title="Add">+</button>
      </form>
    </div>
  `;

  setTimeout(() => {
    // Drag via header only
    const header = el.querySelector('.widget-header');
    if (header) header.onmousedown = () => { el.draggable = true; };
    el.addEventListener('dragend', () => { el.draggable = false; });
    document.addEventListener('mouseup', () => { el.draggable = false; });

    // Pass only the id, never the object — a sync poll can replace the whole
    // state.widgets array with fresh objects at any time. Every handler below
    // looks up the live widget fresh from state.widgets at the moment it acts,
    // so it never mutates an orphaned copy that silently fails to persist.
    wireTodoWidget(w.id, el);
  }, 0);

  return el;
}

function buildTodoListHTML(w) {
  if (!w.todos || w.todos.length === 0) return '<li class="todo-empty">No tasks yet</li>';
  return w.todos.map(t => `
    <li class="todo-item${t.done ? ' todo-done' : ''}" data-todo-id="${escHtml(t.id)}">
      <button class="todo-check" data-todo-toggle="${escHtml(t.id)}" data-widget-id="${w.id}"
        title="${t.done ? 'Mark incomplete' : 'Mark complete'}">${t.done ? '✓' : ''}</button>
      <span class="todo-text" data-todo-edit="${escHtml(t.id)}" data-widget-id="${w.id}"
        title="Click to edit">${escHtml(t.text)}</span>
      <button class="icon-btn todo-delete" data-todo-delete="${escHtml(t.id)}" data-widget-id="${w.id}"
        title="Delete">✕</button>
    </li>
  `).join('');
}

function refreshTodoList(widgetId) {
  const w = state.widgets.find(x => x.id === widgetId);
  if (!w) return;
  const list = document.getElementById('todo-list-' + widgetId);
  if (list) list.innerHTML = buildTodoListHTML(w);
  // Refresh the count in the header
  const card = document.querySelector(`[data-widget-id="${widgetId}"].todo-widget`);
  if (card) {
    const count = card.querySelector('.col-count');
    if (count) {
      const done = w.todos.filter(t => t.done).length;
      const total = w.todos.length;
      count.textContent = total > 0 ? done + '/' + total : '';
    }
  }
  wireTodoListEvents(widgetId);
}

function wireTodoWidget(widgetId, el) {
  // Add form submit
  const form = document.getElementById('todo-form-' + widgetId);
  const input = document.getElementById('todo-input-' + widgetId);
  if (form && input) {
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const w = state.widgets.find(x => x.id === widgetId);
      if (!w) return;
      if (!w.todos) w.todos = [];
      w.todos.push({ id: uid(), text, done: false });
      input.value = '';
      save();
      refreshTodoList(widgetId);
    };
    // Prevent the form input from triggering card drag
    input.addEventListener('mousedown', (e) => e.stopPropagation());
  }

  // Clear completed button
  const clearBtn = el.querySelector('[data-todo-clear]');
  if (clearBtn) {
    clearBtn.onclick = () => {
      const w = state.widgets.find(x => x.id === widgetId);
      if (!w || !w.todos) return;
      w.todos = w.todos.filter(t => !t.done);
      save();
      refreshTodoList(widgetId);
    };
  }

  wireTodoListEvents(widgetId);
}

function wireTodoListEvents(widgetId) {
  // Toggle done
  document.querySelectorAll(`[data-todo-toggle][data-widget-id="${widgetId}"]`).forEach(btn => {
    btn.onclick = () => {
      const w = state.widgets.find(x => x.id === widgetId);
      if (!w) return;
      const item = w.todos && w.todos.find(t => t.id === btn.dataset.todoToggle);
      if (!item) return;
      item.done = !item.done;
      save();
      refreshTodoList(widgetId);
    };
  });

  // Inline edit — click the text to edit it
  document.querySelectorAll(`[data-todo-edit][data-widget-id="${widgetId}"]`).forEach(span => {
    span.onclick = () => {
      const w = state.widgets.find(x => x.id === widgetId);
      if (!w) return;
      const item = w.todos && w.todos.find(t => t.id === span.dataset.todoEdit);
      if (!item) return;
      const newText = prompt('Edit task:', item.text);
      if (newText === null) return;  // cancelled
      if (!newText.trim()) {
        // Empty — delete it
        w.todos = w.todos.filter(t => t.id !== item.id);
      } else {
        item.text = newText.trim();
      }
      save();
      refreshTodoList(widgetId);
    };
  });

  // Delete
  document.querySelectorAll(`[data-todo-delete][data-widget-id="${widgetId}"]`).forEach(btn => {
    btn.onclick = () => {
      const w = state.widgets.find(x => x.id === widgetId);
      if (!w) return;
      w.todos = w.todos ? w.todos.filter(t => t.id !== btn.dataset.todoDelete) : [];
      save();
      refreshTodoList(widgetId);
    };
  });
}
