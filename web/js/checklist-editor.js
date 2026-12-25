// Área "Checklist": editor de lista feito para o teclado.
// Enter: novo item abaixo · Shift+Enter: nova categoria · Backspace numa linha vazia: apaga · ↑/↓: navega.
// O estado local é a fonte da verdade enquanto a área está aberta; grava sozinho meio segundo depois de cada mudança.
(function () {
  "use strict";

  const { $, V } = App;
  const ICON_X = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

  let cats = [];
  let items = [];
  let timer = null;
  let dirty = false;
  let locked = false;
  let openId = null;   // item com urgência e prazo abertos

  const blank = (category) => ({ id: V.newId(), text: "", category });
  const known = (id) => cats.some((c) => c.id === id);

  function load() {
    const cl = App.config.checklist;
    cats = cl.categories.map((c) => Object.assign({}, c));
    items = cl.items.map((i) => Object.assign({}, i));
    if (!items.length && !cats.length) items.push(blank(null));
  }

  function setStatus(text, isError) {
    App.setHint("cl-status", text, isError);
  }

  // ---------- gravação ----------
  function schedule() {
    dirty = true;
    setStatus("Salvando…");
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  }

  async function save() {
    clearTimeout(timer);
    timer = null;
    if (!dirty || locked) return;
    dirty = false;
    // Linhas vazias ficam só na tela; o serviço guarda o que tem texto.
    const categories = cats.map((c) => ({ id: c.id, name: c.name.trim().slice(0, 30) || "Sem nome" }));
    const list = items.filter((i) => i.text.trim())
      .map((i) => Object.assign({}, i, { text: i.text.trim().slice(0, 200), category: known(i.category) ? i.category : null }));
    const res = await Backend.saveChecklist(categories, list);
    if (res.ok) {
      App.config.checklist = { categories, items: list };
      if (!dirty) setStatus("Salvo");
      return;
    }
    dirty = true;
    setStatus(res.error === "block_active" ? "A lista fica travada durante a sessão." : res.message || "Não consegui salvar. Tentando de novo na próxima mudança.", true);
  }

  // ---------- desenho ----------
  function removeBtn(label, onClick) {
    const b = App.el("button", "chip-remove");
    b.type = "button";
    b.tabIndex = -1;   // pelo teclado, apaga-se com Backspace
    b.setAttribute("aria-label", label);
    b.innerHTML = ICON_X;
    b.disabled = locked;
    b.addEventListener("click", onClick);
    return b;
  }

  function field(kind, obj) {
    const inp = App.el("input", "ol-input" + (kind === "cat" ? " ol-cat-input" : ""));
    inp.value = kind === "cat" ? obj.name : obj.text;
    inp.placeholder = kind === "cat" ? "Nome da categoria" : "Novo item";
    inp.maxLength = kind === "cat" ? 30 : 200;
    inp.dataset.kind = kind;
    inp.dataset.id = obj.id;
    inp.disabled = locked;
    inp.setAttribute("aria-label", kind === "cat" ? "Nome da categoria" : "Item da checklist");
    inp.addEventListener("input", () => {
      if (kind === "cat") obj.name = inp.value;
      else obj.text = inp.value;
      schedule();
    });
    return inp;
  }

  async function complete(item) {
    await save();   // o serviço precisa conhecer o item como está na tela
    await Tasks.complete(item, () => {
      if (!App.config.checklist.items.some((i) => i.id === item.id)) items = items.filter((i) => i.id !== item.id);
      ensureRow();
      draw();
    });
  }

  function itemRow(item) {
    const row = App.el("div", "ol-row ol-item");
    const box = App.el("input", "ol-check");
    box.type = "checkbox";
    box.disabled = locked;
    box.setAttribute("aria-label", "Concluir item");
    box.addEventListener("change", () => {
      if (!item.text.trim()) { box.checked = false; return; }
      box.disabled = true;
      complete(item);
    });
    const open = openId === item.id && !locked;
    const meta = Tasks.detailsButton(item, open, () => {
      openId = open ? null : item.id;
      draw(open ? item.id : null);
      if (!open) $("outline").querySelector(".task-details button").focus();
    });
    meta.disabled = locked;
    row.append(box, field("item", item), meta,
      removeBtn("Apagar item", () => { items = items.filter((i) => i !== item); ensureRow(); draw(); schedule(); }));
    if (open) {
      row.appendChild(Tasks.details(item, (next, sel) => {
        items = items.map((i) => (i.id === item.id ? Object.assign(next, { text: i.text, category: i.category }) : i));
        draw();
        const target = sel && $("outline").querySelector(sel);
        if (target) target.focus();
        schedule();
      }));
    }
    return row;
  }

  function catRow(cat) {
    const row = App.el("div", "ol-row ol-cat");
    row.append(field("cat", cat), removeBtn("Apagar categoria (os itens ficam sem categoria)", () => {
      items.forEach((i) => { if (i.category === cat.id) i.category = null; });
      cats = cats.filter((c) => c !== cat);
      draw();
      schedule();
    }));
    return row;
  }

  function draw(focusId, caretAtStart) {
    locked = !!(App.state && App.state.active);
    $("cl-lock").hidden = !locked;
    $("cl-add-item").disabled = $("cl-add-cat").disabled = locked;
    const root = $("outline");
    root.replaceChildren();
    items.filter((i) => !known(i.category)).forEach((i) => root.appendChild(itemRow(i)));
    cats.forEach((c) => {
      root.appendChild(catRow(c));
      items.filter((i) => i.category === c.id).forEach((i) => root.appendChild(itemRow(i)));
    });
    if (focusId) focus(focusId, caretAtStart);
  }

  function focus(id, atStart) {
    const inp = $("outline").querySelector('[data-id="' + id + '"]');
    if (!inp) return;
    inp.focus();
    const pos = atStart ? 0 : inp.value.length;
    inp.setSelectionRange(pos, pos);
  }

  function ensureRow() {
    if (!items.length && !cats.length) items.push(blank(null));
  }

  // ---------- teclado ----------
  function addItemAfter(kind, id) {
    let item;
    if (kind === "item") {
      const idx = items.findIndex((i) => i.id === id);
      item = blank(items[idx].category);
      items.splice(idx + 1, 0, item);
    } else {
      item = blank(id);
      const first = items.findIndex((i) => i.category === id);
      if (first < 0) items.push(item);
      else items.splice(first, 0, item);
    }
    draw(item.id);
    schedule();
  }

  function addCategoryAfter(kind, id) {
    let catId = kind === "cat" ? id : (items.find((i) => i.id === id) || {}).category;
    if (kind === "item") {   // um item vazio vira a nova categoria
      const item = items.find((i) => i.id === id);
      if (item && !item.text.trim()) items = items.filter((i) => i !== item);
    }
    const cat = { id: V.newId(), name: "" };
    cats.splice(known(catId) ? cats.findIndex((c) => c.id === catId) + 1 : 0, 0, cat);
    draw(cat.id);
    schedule();
  }

  // Backspace numa linha vazia: apaga e volta para a linha de cima.
  function removeEmpty(kind, id, inputs, idx) {
    if (kind === "cat" && items.some((i) => i.category === id)) return false;
    if (inputs.length < 2) return false;
    const prev = inputs[idx - 1] || inputs[idx + 1];
    if (kind === "cat") cats = cats.filter((c) => c.id !== id);
    else items = items.filter((i) => i.id !== id);
    draw(prev.dataset.id);
    schedule();
    return true;
  }

  function onKey(e) {
    const t = e.target;
    if (!t.dataset || !t.dataset.kind || locked) return;
    const { kind, id } = t.dataset;
    const inputs = [...$("outline").querySelectorAll(".ol-input")];
    const idx = inputs.indexOf(t);
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) return addCategoryAfter(kind, id);
      if (kind === "item" && !t.value.trim()) return;   // não empilha linhas vazias
      return addItemAfter(kind, id);
    }
    if (e.key === "Backspace" && t.value === "" && removeEmpty(kind, id, inputs, idx)) return e.preventDefault();
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const next = inputs[idx + (e.key === "ArrowUp" ? -1 : 1)];
      if (next) { e.preventDefault(); focus(next.dataset.id); }
    }
    if (e.key === "Escape") t.blur();
  }

  // ---------- área ----------
  function render() {
    if (!dirty) load();
    openId = null;
    draw();
    const last = [...$("outline").querySelectorAll(".ol-input")].pop();
    if (last && !locked) focus(last.dataset.id);
    setStatus(dirty ? "Salvando…" : "");
  }

  function init() {
    $("outline").addEventListener("keydown", onKey);
    $("cl-add-item").addEventListener("click", () => {
      const lastCat = cats[cats.length - 1];
      const item = blank(lastCat ? lastCat.id : null);
      items.push(item);
      draw(item.id);
      schedule();
    });
    $("cl-add-cat").addEventListener("click", () => {
      const cat = { id: V.newId(), name: "" };
      cats.push(cat);
      draw(cat.id);
      schedule();
    });
  }

  App.areas.checklist = {
    init,
    render,
    async reload() { await save(); load(); draw(); },
    leave() { if (timer) save(); },
    tick() {
      // A sessão começou ou acabou com a área aberta: trava/destrava (e relê a lista que a sessão atualizou).
      if (App.area === "checklist" && locked !== !!App.state.active) {
        if (!dirty) load();
        draw();
      }
    },
  };
})();
