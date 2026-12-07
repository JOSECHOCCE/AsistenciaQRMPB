// Public, synthetic examples only. No API calls, credentials or persistent storage.
globalThis.LandingDemo = (() => {
  const kinds = ['puntual', 'tarde', 'manual'];
  const times = [
    ['07:38 AM', '07:53 AM', '07:41 AM'],
    ['01:38 PM', '01:53 PM', '01:41 PM'],
  ];
  const gate = (child, kind) => ({ kind, time: times[child][kinds.indexOf(kind)] });
  const empty = () => ({ gate: null, preview: null, classPresent: false });

  function create() {
    const students = [empty(), empty()];
    function student(child) {
      if (child !== 0 && child !== 1) throw new RangeError('Unknown demo student');
      return students[child];
    }
    return {
      previewGate(child, kind) {
        const current = student(child);
        if (!kinds.includes(kind)) throw new RangeError('Unknown demo scenario');
        current.preview = gate(child, kind);
      },
      confirmGate(child) {
        const current = student(child);
        if (!current.preview) return false;
        current.gate = current.preview;
        current.preview = null;
        return true;
      },
      markClass(child) {
        student(child).classPresent = true;
      },
      reset(child) {
        student(child);
        students[child] = empty();
      },
      snapshot(child, day = 0) {
        const current = student(child);
        if (![0, 1, 2].includes(day)) throw new RangeError('Unknown demo day');
        const result = day === 0 ? current : day === 1
          ? { gate: gate(child, 'tarde'), preview: null, classPresent: true }
          : { gate: null, preview: null, classPresent: false };
        return {
          gate: result.gate ? { ...result.gate } : null,
          preview: result.preview ? { ...result.preview } : null,
          classPresent: result.classPresent,
          justified: day === 2,
          shift: child === 0 ? 'Turno Mañana' : 'Turno Tarde',
          date: ['Viernes 16 de Octubre', 'Miércoles 14 de Octubre', 'Jueves 08 de Octubre'][day],
        };
      },
    };
  }
  return { create };
})();
