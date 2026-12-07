(() => {
  const demo = document.querySelector('[data-gate-demo]');
  if (!demo) return;

  const students = [
    { name: 'Valeria Ramos', initials: 'VR', section: '3.º A', time: '07:21' },
    { name: 'Mateo Ríos', initials: 'MR', section: '4.º B', time: '07:22' },
  ];
  const scenes = [
    { step: 0, student: 0, recent: [], next: 1 },
    { step: 1, student: 0, recent: [], next: 2, back: 0 },
    { step: 2, student: 0, recent: [0], next: 3 },
    { step: 1, student: 1, recent: [0], next: 4, back: 2 },
    { step: 2, student: 1, recent: [1, 0], next: 0 },
  ];
  const assets = '/landing/gate-demo/';
  const tabs = Array.from(demo.querySelectorAll('[role="tab"]'));
  const panels = Array.from(demo.querySelectorAll('[role="tabpanel"]'));
  const demoButton = demo.querySelector('[data-gate-demo-action="open"]');
  const stage = demo.querySelector('.gate-demo__stage');
  const recentTemplate = demo.querySelector('template');
  const announcement = demo.querySelector('[data-gate-demo-announcement]');
  const clock = demo.querySelector('[data-gate-demo-clock]');
  let sceneIndex = 0;

  function setText(container, field, value) {
    container.querySelector('[data-gate-demo-' + field + ']').textContent = value;
  }

  function updateButton(button, label, outlined) {
    setText(button, 'label', label);
    button.classList.toggle('gate-demo__action--outline', outlined);
    button.querySelector('img').src = assets + (outlined ? 'arrow-wine.svg' : 'arrow-light.svg');
  }

  function renderRecent(panel, recent) {
    const rows = recent.map((id) => {
      const record = recentTemplate.content.cloneNode(true);
      setText(record, 'name', students[id].name);
      const time = record.querySelector('time');
      time.textContent = students[id].time;
      time.dateTime = students[id].time;
      return record;
    });
    panel.querySelector('[data-gate-demo-recent]').replaceChildren(...rows);
    panel.querySelector('[data-gate-demo-no-records]').hidden = recent.length > 0;
  }

  function showScene(index, focusAction = false) {
    sceneIndex = index;
    const scene = scenes[index];
    const student = students[scene.student];
    const panel = panels[scene.step];
    demo.style.setProperty('--gate-demo-step', scene.step);
    clock.textContent = student.time.replace(/^0/, '');

    tabs.forEach((tab, step) => {
      const active = step === scene.step;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[step].inert = !active;
      panels[step].setAttribute('aria-hidden', String(!active));
    });

    if (scene.step === 1) {
      setText(panel, 'name', student.name);
      setText(panel, 'initials', student.initials);
      setText(panel, 'section', student.section);
    }

    if (scene.step === 2) {
      const complete = scene.next === 0;
      setText(panel, 'summary', student.name + ' · ' + student.time);
      panel.querySelector('[data-gate-demo-next-card]').hidden = complete;
      panel.querySelector('[data-gate-demo-empty-camera]').hidden = !complete;
      updateButton(panel.querySelector('button'), complete ? 'Repetir demo' : 'Escanear siguiente', complete);
    }

    renderRecent(panel, scene.recent);
    updateButton(demoButton, index === 0 ? 'Probar un ingreso' : 'Reiniciar demo', index !== 0);
    announcement.textContent = scene.step === 2
      ? 'Ingreso de ' + student.name + ' confirmado a las ' + student.time + '. Lector listo.'
      : '';

    if (focusAction) {
      const action = panel.querySelector('[data-gate-demo-action="advance"]');
      action.focus({ preventScroll: true });
    }
  }

  function selectStep(step) {
    if (step === scenes[sceneIndex].step) return;
    const destinations = sceneIndex >= 3 ? [0, 3, 4] : [0, 1, 2];
    showScene(destinations[step]);
  }

  demo.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (!button || !demo.contains(button)) return;
    const tabIndex = tabs.indexOf(button);
    const scene = scenes[sceneIndex];

    if (tabIndex >= 0) {
      selectStep(tabIndex);
    } else if (button.dataset.gateDemoAction === 'open') {
      const starting = sceneIndex === 0;
      showScene(starting ? 1 : 0, starting);
      if (starting && window.matchMedia('(max-width: 900px)').matches) {
        stage.scrollIntoView({ block: 'start' });
      }
    } else if (button.dataset.gateDemoAction === 'advance') {
      showScene(scene.next, true);
    } else if (button.dataset.gateDemoAction === 'back' && scene.back !== undefined) {
      showScene(scene.back, true);
    }
  });

  demo.querySelector('[role="tablist"]').addEventListener('keydown', (event) => {
    const current = tabs.indexOf(event.target);
    if (current < 0) return;
    const target = {
      ArrowDown: (current + 1) % tabs.length,
      ArrowUp: (current + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (typeof target !== 'number') return;
    event.preventDefault();
    selectStep(target);
    tabs[target].focus();
  });

  showScene(0);
})();
