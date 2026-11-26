// Checklist com categorias, em dois modos:
// "view" (somente leitura, na Nova sessão) e "session" (durante o bloqueio: marca itens e adiciona novos).
// A edição completa fica na área Checklist (checklist-editor.js).
// onChange(items) grava e devolve true se deu certo; aí a lista se redesenha.
(function () {
  "use strict";

  function Checklist(root, opts) {
    let items = opts.items.slice();
    const categories = opts.categories;
    const session = opts.mode === "session";
    const el = App.el;

    async function change(nextItems, focusSel) {
      if (!(await opts.onChange(nextItems))) return;
      items = nextItems;
      draw();
      if (focusSel) root.querySelector(focusSel).focus();
    }

    function itemRow(item) {
      const li = el("li", "cl-item" + (item.done ? " done" : ""));
      if (!session) {
        li.appendChild(el("span", "cl-text", item.text));
        return li;
      }
      const label = el("label", "cl-check");
      const box = el("input");
      box.type = "checkbox";
      box.checked = item.done;
      box.addEventListener("change", () => change(items.map((i) => (i === item ? Object.assign({}, i, { done: box.checked }) : i))));
      label.append(box, el("span", "", item.text));
      li.appendChild(label);
      return li;
    }

    function draw() {
      root.replaceChildren();
      const loose = items.filter((i) => !categories.some((c) => c.id === i.category));
      const groups = [{ c: null, list: loose }].concat(categories.map((c) => ({ c, list: items.filter((i) => i.category === c.id) })));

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
        root.appendChild(el("p", "cl-empty", session ? "Nenhum item nesta sessão." : "Nenhum item ainda. Monte sua checklist na área Checklist."));
      }
      if (!session) return;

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
        change(items.concat({ id: App.V.newId(), text: text.slice(0, 200), category: select && select.value ? select.value : null, done: false }), ".cl-add input");
      });
      root.appendChild(form);
    }

    draw();
  }

  window.Checklist = Checklist;
})();
