// Peças das tarefas usadas em mais de uma área.
// Checklist(root, opts) desenha a lista com categorias, em três modos:
// "view" (somente leitura, na Nova sessão), "session" (durante o bloqueio: marca e adiciona) e
// "home" (Início: conclui, adiciona e define urgência e prazo, com as prioridades no topo).
// A edição completa fica na área Checklist (checklist-editor.js).
// onChange(items) grava e devolve true se deu certo; aí a lista se redesenha. onDone(item) conclui (modo "home").
(function () {
  "use strict";

  const { V, el } = App;
  const URGENCY = { high: "Alta", medium: "Média", low: "Baixa" };
  const ICON_FLAG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14V2.5h8l-2 3 2 3H4"/></svg>';

  // Etiquetas de urgência e prazo; null se a tarefa não tem nenhum dos dois.
  function chips(item) {
    if (!item.urgency && !item.due) return null;
    const box = el("span", "task-chips");
    if (item.urgency) {
      const c = el("span", "task-chip urgency-" + item.urgency, URGENCY[item.urgency]);
      c.title = "Urgência " + URGENCY[item.urgency].toLowerCase();
      box.appendChild(c);
    }
    if (item.due) {
      const today = V.isoDate(new Date());
      box.appendChild(el("span", "task-chip" + (item.due < today ? " due-late" : item.due === today ? " due-today" : ""), V.dueLabel(item.due, new Date())));
    }
    return box;
  }

  // Botão que mostra as etiquetas (ou uma bandeira) e abre os detalhes.
  function detailsButton(item, open, onClick) {
    const b = el("button", "task-meta");
    b.type = "button";
    b.setAttribute("aria-expanded", String(open));
    b.setAttribute("aria-label", "Urgência e prazo de " + (item.text || "novo item"));
    b.title = "Urgência e prazo";
    const c = chips(item);
    if (c) { b.classList.add("has-chips"); b.appendChild(c); } else b.innerHTML = ICON_FLAG;
    b.addEventListener("click", onClick);
    return b;
  }

  // Linha de edição. onChange(item novo, seletor para devolver o foco).
  function details(item, onChange) {
    const row = el("div", "task-details");
    const set = (key, value, sel) => {
      const next = Object.assign({}, item, { [key]: value });
      if (!value) delete next[key];
      onChange(next, sel);
    };
    const group = el("div", "segmented segmented-sm");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", "Urgência");
    [["", "Sem urgência"], ["low", "Baixa"], ["medium", "Média"], ["high", "Alta"]].forEach(([value, label]) => {
      const b = el("button", "", label);
      b.type = "button";
      b.dataset.urgency = value;
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String((item.urgency || "") === value));
      b.addEventListener("click", () => set("urgency", value, '.task-details [data-urgency="' + value + '"]'));
      group.appendChild(b);
    });
    const label = el("label", "task-due", "Prazo");
    const date = el("input", "input");
    date.type = "date";
    date.value = item.due || "";
    // Ao digitar o ano, o campo passa por datas como 0002: só vale a partir de 20xx. Vazio só vale ao sair do campo.
    date.addEventListener("change", () => {
      if (date.value.startsWith("20") && date.value !== item.due) set("due", date.value, ".task-details input");
    });
    date.addEventListener("blur", () => { if (!date.value && !date.validity.badInput && item.due) set("due", "", null); });
    label.appendChild(date);
    row.append(group, label);
    return row;
  }

  let toastTimer = null;
  function toast(text, onUndo) {
    const box = App.$("toast");
    box.replaceChildren(el("span", "", text));
    if (onUndo) {
      const b = el("button", "link", "Desfazer");
      b.type = "button";
      b.addEventListener("click", () => { box.hidden = true; onUndo(); });
      box.appendChild(b);
    }
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 7000);
  }

  // Conclui fora de sessão, com Desfazer. after() roda com App.config já atualizado.
  async function complete(item, after) {
    const run = async (call) => {
      const res = await call(item.id);
      if (!res.ok) toast(res.error === "block_active" ? "Durante a sessão, marque na tela dela." : res.message || "Não consegui falar com o serviço.");
      await App.loadConfig();
      return res.ok;
    };
    if (await run(Backend.completeTask)) {
      toast("Concluída: " + item.text, async () => {
        await run(Backend.undoTask);
        if (App.area === "home" || App.area === "checklist") App.areas[App.area].reload();
      });
    }
    after();
  }

  function Checklist(root, opts) {
    let items = opts.items.slice();
    const categories = opts.categories;
    const session = opts.mode === "session";
    const home = opts.mode === "home";

    async function change(nextItems, focusSel) {
      if (!(await opts.onChange(nextItems))) return;
      items = nextItems;
      draw();
      const target = focusSel && root.querySelector(focusSel);
      if (target) target.focus();
    }

    function itemRow(item) {
      const li = el("li", "cl-item" + (item.done ? " done" : ""));
      const tags = chips(item);
      if (!session && !home) {
        li.appendChild(el("span", "cl-text", item.text));
        if (tags) li.appendChild(tags);
        return li;
      }
      const label = el("label", "cl-check");
      const box = el("input");
      box.type = "checkbox";
      box.checked = !!item.done;
      box.addEventListener("change", () => {
        if (home) { box.disabled = true; return opts.onDone(item); }
        change(items.map((i) => (i === item ? Object.assign({}, i, { done: box.checked }) : i)));
      });
      label.append(box, el("span", "cl-text", item.text));
      li.appendChild(label);
      if (!home) {
        if (tags) li.appendChild(tags);
        return li;
      }
      const open = root.dataset.open === item.id;
      li.appendChild(detailsButton(item, open, () => {
        root.dataset.open = open ? "" : item.id;
        draw();
        const target = root.querySelector(open ? ".cl-add input" : ".task-details button");
        if (target) target.focus();
      }));
      if (open) li.appendChild(details(item, (next, sel) => change(items.map((i) => (i === item ? next : i)), sel)));
      return li;
    }

    function draw() {
      root.replaceChildren();
      const top = home ? V.priorities(items, new Date()) : [];
      const rest = items.filter((i) => !top.includes(i));
      const loose = rest.filter((i) => !categories.some((c) => c.id === i.category));
      const groups = [{ c: null, list: loose }].concat(categories.map((c) => ({ c, list: rest.filter((i) => i.category === c.id) })));
      if (top.length) groups.unshift({ c: { name: "Prioridades" }, list: top });

      groups.forEach(({ c, list }) => {
        if (!c && !list.length) return;
        if (c && !list.length && !session) return;   // na sessão aparece a lista inteira, até categorias vazias
        const group = el("div", "cl-group");
        if (c || categories.length) group.appendChild(el("div", "cl-head", c ? c.name : "Sem categoria"));
        const ul = el("ul", "cl-list");
        list.forEach((item) => ul.appendChild(itemRow(item)));
        if (!list.length) ul.appendChild(el("li", "cl-item cl-none", "Nada aqui ainda."));
        group.appendChild(ul);
        root.appendChild(group);
      });
      if (!items.length && !(session && categories.length)) {
        root.appendChild(el("p", "cl-empty", session ? "Nenhum item nesta sessão." : home ? "Nada pendente." : "Nenhum item ainda. Monte sua checklist na área Checklist."));
      }
      if (session || home) root[home ? "prepend" : "append"](addForm());
    }

    function addForm() {
      const form = el("form", "cl-add");
      form.noValidate = true;
      const input = el("input", "input");
      input.placeholder = "Novo item";
      input.maxLength = 200;
      input.setAttribute("aria-label", "Novo item da checklist");
      form.appendChild(input);
      let select = null;
      if (categories.length) {
        select = el("select", "input");
        select.setAttribute("aria-label", "Categoria");
        select.appendChild(new Option("Sem categoria", ""));
        categories.forEach((c) => select.appendChild(new Option(c.name, c.id)));
        select.value = root.dataset.cat && categories.some((c) => c.id === root.dataset.cat) ? root.dataset.cat : "";
        select.addEventListener("change", () => { root.dataset.cat = select.value; });
        form.appendChild(select);
      }
      const add = el("button", "btn btn-primary", "Adicionar");
      add.type = "submit";
      form.appendChild(add);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return input.focus();
        const item = { id: V.newId(), text: text.slice(0, 200), category: select && select.value ? select.value : null };
        if (session) item.done = false;
        change(items.concat(item), ".cl-add input");
      });
      return form;
    }

    draw();
  }

  window.Checklist = Checklist;
  window.Tasks = { detailsButton, details, complete };
})();
