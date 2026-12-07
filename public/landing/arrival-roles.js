(() => {
  const roles = document.querySelector('[data-arrival-roles]');
  if (!roles) return;

  const tabList = roles.querySelector('[role="tablist"]');
  const tabs = [...tabList.querySelectorAll('[role="tab"]')];
  const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));

  function selectRole(selectedIndex) {
    tabs.forEach((tab, index) => {
      const selected = index === selectedIndex;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[index].hidden = !selected;
    });
    tabList.style.setProperty('--selected-role', selectedIndex);
  }

  tabs.forEach((tab, index) => tab.addEventListener('click', () => selectRole(index)));
  tabList.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(event.target);
    if (index === -1) return;

    const choices = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const nextIndex = choices[event.key];
    if (!Number.isInteger(nextIndex)) return;

    event.preventDefault();
    selectRole(nextIndex);
    tabs[nextIndex].focus();
  });

  const gate = roles.querySelector('[data-arrival-gate]');
  const confirmButton = roles.querySelector('[data-arrival-confirm]');
  const gateStatus = roles.querySelector('[data-arrival-gate-status]');
  confirmButton.addEventListener('click', () => {
    const confirmed = gate.toggleAttribute('data-confirmed');
    confirmButton.textContent = confirmed ? 'Volver a la verificación' : 'Ver ingreso confirmado';
    gateStatus.textContent = confirmed ? 'Ingreso confirmado · 07:21' : 'Identidad por verificar';
  });

  const family = roles.querySelector('[data-arrival-family]');
  const familyButton = roles.querySelector('[data-arrival-family-toggle]');
  const familyDetail = document.getElementById(familyButton.getAttribute('aria-controls'));
  familyButton.addEventListener('click', () => {
    const expanded = family.toggleAttribute('data-expanded');
    familyButton.setAttribute('aria-expanded', String(expanded));
    familyButton.textContent = expanded ? 'Ocultar detalle' : 'Ver detalle del ingreso';
    familyDetail.setAttribute('aria-hidden', String(!expanded));
  });

  const shifts = {
    morning: {
      label: 'Mañana',
      level: 'Primaria',
      grades: [
        [
          { name: '1.º A', registered: 31, enrolled: 32, late: 1 },
          { name: '1.º B', registered: 29, enrolled: 31, late: 2 },
        ],
        [
          { name: '2.º A', registered: 27, enrolled: 30, late: 1 },
          { name: '2.º B', registered: 26, enrolled: 29, late: 1 },
        ],
        [
          { name: '3.º A', registered: 24, enrolled: 27, late: 2 },
          { name: '3.º B', registered: 27, enrolled: 29, late: 0 },
        ],
      ],
    },
    afternoon: {
      label: 'Tarde',
      level: 'Secundaria',
      grades: [
        [
          { name: '1.º A', registered: 27, enrolled: 29, late: 2 },
          { name: '1.º B', registered: 27, enrolled: 29, late: 1 },
        ],
        [
          { name: '2.º A', registered: 24, enrolled: 27, late: 1 },
          { name: '2.º B', registered: 23, enrolled: 26, late: 1 },
        ],
        [
          { name: '3.º A', registered: 23, enrolled: 25, late: 2 },
          { name: '3.º B', registered: 22, enrolled: 24, late: 1 },
        ],
      ],
    },
  };

  function totals(sections) {
    return sections.reduce((sum, section) => ({
      registered: sum.registered + section.registered,
      enrolled: sum.enrolled + section.enrolled,
      late: sum.late + section.late,
    }), { registered: 0, enrolled: 0, late: 0 });
  }

  function gradeRow(tag, name, { registered, enrolled, late }) {
    const row = document.createElement(tag);
    row.className = 'arrival-grades__row';
    const values = [
      ['', name],
      ['Ingresos', registered + ' de ' + enrolled],
      ['Tardanzas', late],
      ['Por registrar', enrolled - registered],
    ];
    for (const [label, value] of values) {
      const cell = document.createElement('span');
      if (label) {
        const caption = document.createElement('span');
        caption.className = 'sr-only';
        caption.textContent = label + ': ';
        cell.append(caption);
      }
      cell.append(String(value));
      row.append(cell);
    }
    return row;
  }

  const shiftButtons = [...roles.querySelectorAll('[data-arrival-shift]')];
  const shiftSelector = roles.querySelector('.arrival-shifts');
  const level = roles.querySelector('[data-arrival-level]');
  const registeredTotal = roles.querySelector('[data-arrival-total]');
  const metricRows = [...roles.querySelectorAll('[data-arrival-metric]')];
  const gradeTitle = roles.querySelector('[data-arrival-grades-title]');
  const gradeList = roles.querySelector('[data-arrival-grades]');
  const gradeButton = roles.querySelector('[data-arrival-grades-toggle]');
  const gradeDetail = document.getElementById(gradeButton.getAttribute('aria-controls'));
  const chartScale = Math.max(...Object.values(shifts).map((shift) => totals(shift.grades.flat()).enrolled));

  function selectShift(name) {
    const shift = shifts[name];
    const { registered, enrolled, late } = totals(shift.grades.flat());
    const counts = { onTime: registered - late, late, pending: enrolled - registered };

    shiftSelector.dataset.shift = name;
    shiftButtons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.arrivalShift === name));
    });
    level.textContent = shift.level;
    registeredTotal.textContent = registered + ' de ' + enrolled;
    metricRows.forEach((row) => {
      const count = counts[row.dataset.arrivalMetric];
      row.querySelector('[data-arrival-count]').textContent = String(count);
      row.style.setProperty('--bar-width', (100 * count / chartScale) + '%');
    });

    gradeTitle.textContent = 'Ingresos por grado · ' + shift.label;
    gradeList.replaceChildren(...shift.grades.map((sections, index) => {
      const details = document.createElement('details');
      details.name = 'arrival-grade';
      details.append(
        gradeRow('summary', (index + 1) + '.º grado', totals(sections)),
        ...sections.map((section) => gradeRow('div', section.name, section)),
      );
      return details;
    }));
  }

  shiftButtons.forEach((button) => button.addEventListener('click', () => {
    if (button.getAttribute('aria-pressed') !== 'true') selectShift(button.dataset.arrivalShift);
  }));
  gradeButton.addEventListener('click', () => {
    const expanded = gradeDetail.hidden;
    gradeDetail.hidden = !expanded;
    gradeButton.setAttribute('aria-expanded', String(expanded));
    gradeButton.textContent = expanded ? 'Ocultar detalle' : 'Ver detalle por grado';
  });
  selectShift('morning');
})();
