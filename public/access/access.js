(function (root) {
  'use strict';
  function createClient(fetcher) {
    async function send(path, body, expected, accepted) {
      try {
        const response = await fetcher(path, { method:'POST', credentials:'same-origin', cache:'no-store', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) });
        if (response.status !== expected) {
          const state = ({401:'anonymous',403:'forbidden',409:'conflict',410:'expired',422:'invalid',429:'rate-limited'})[response.status] || 'unavailable';
          const delay = Number(response.headers.get('Retry-After'));
          return { state, retryAfter: Number.isFinite(delay) && delay > 0 ? Math.min(86400, Math.ceil(delay)) : 30 };
        }
        let data;
        try { data = await response.json(); } catch { return { state:'unavailable' }; }
        return accepted(data);
      } catch { return { state:'offline' }; }
    }
    const ack = data => data && data.status === 'OK' ? {state:'success'} : {state:'unavailable'};
    return {
      acceptInvite: (token,password) => send('/api/v1/invitations/accept',{token,password},200,ack),
      redeemFamilyCode: payload => send('/api/v1/access/family-code',payload,200,ack),
      completeRecovery: (token,newPassword) => send('/api/v1/auth/recovery/complete',{token,newPassword},200,ack),
      requestRecovery: email => send('/api/v1/auth/recovery',{email},202,data => ({state:data && data.status === 'ACCEPTED' ? 'accepted' : 'unavailable'})),
      setupMfa: () => send('/api/v1/auth/mfa/setup',{},200,data => {
        try {
          const uri = new URL(data.provisioningUri);
          const secret = uri.searchParams.get('secret');
          if (uri.protocol !== 'otpauth:' || uri.hostname !== 'totp' || !/^[A-Z2-7]{16,128}$/.test(secret || '') || !data.enrollmentId || !Number.isFinite(Date.parse(data.expiresAt)) || Date.parse(data.expiresAt) <= Date.now()) return {state:'unavailable'};
          return {state:'setup',secret,expiresAt:data.expiresAt};
        } catch { return {state:'unavailable'}; }
      }),
      verifyMfa: async code => {
        const result = await send('/api/v1/auth/mfa/verify',{code},200,ack);
        if (!['success','anonymous'].includes(result.state)) return result;
        try {
          const response = await fetcher('/api/v1/me',{credentials:'same-origin',cache:'no-store'});
          if (response.status === 401) return {state:'anonymous'};
          if (response.status !== 200) return {state:'unavailable'};
          const session = await response.json();
          if (!session || typeof session.accountId !== 'string' || !Array.isArray(session.roles) || !session.roles.length || !(Date.parse(session.expiresAt) > Date.now())) return {state:'unavailable'};
          // A wrong code and an expired session both return 401; canonical state distinguishes them.
          if (result.state === 'anonymous') return {state:'invalid-code'};
          return session.mfaVerified === true ? {state:'authenticated'} : {state:'unavailable'};
        } catch { return {state:'offline'}; }
      },
    };
  }
  function readEntry(env) {
    const url = new URL(env.location.href);
    const permitted = ['invitation','recovery','reset','setup','mfa','family'];
    const selected = url.searchParams.get('flow');
    const flow = permitted.includes(selected) ? selected : 'invitation';
    const hashParams = new URLSearchParams(url.hash.slice(1));
    const token = hashParams.get('token') || '';
    const code = (hashParams.get('code') || '').trim().toUpperCase();
    url.hash = ''; url.searchParams.delete('token'); url.searchParams.delete('code');
    env.history.replaceState(null,'',url.pathname + url.search);
    const cleanToken = token.length >= 32 && token.length <= 512 ? token : '';
    if (flow === 'family') {
      return { flow, token: cleanToken, code: /^[A-Z0-9-]{8,32}$/.test(code) ? code : '' };
    }
    return { flow, token: cleanToken };
  }
  root.SchoolAccess = {createClient,readEntry};
  if (typeof document === 'undefined') return;
  const doc = document, env = window;
  const entry = readEntry(env), flow = entry.flow, initialFamilyCode = entry.code;
  let token = entry.token, busy = false, alive = true, retryTimer, expiryTimer;
  entry.token = ''; entry.code = '';
  const api = createClient(env.fetch.bind(env));
  const view = [...doc.querySelectorAll('[data-view]')].find(item => item.dataset.view === flow);
  doc.querySelectorAll('[data-view]').forEach(item => { item.hidden = item !== view; });
  const form = view.querySelector('form'), primary = form.querySelector('.primary');
  const notice = view.querySelector('[data-notice]');
  const words = {
    success:['Solicitud confirmada','Tu contraseña está guardada. Vuelve a iniciar sesión para continuar.'],
    accepted:['Revisa tu correo','Si los datos corresponden a una cuenta, recibirás las indicaciones por el canal verificado.'],
    expired:['Este enlace ya no está disponible','Puede haber vencido o haberse utilizado. Solicita nuevas indicaciones a la institución.'],
    invalid:['No fue posible continuar','Revisa los datos. Si abriste un enlace, solicita uno nuevo a la institución.'],
    'invalid-code':['No pudimos verificar el código','Revisa el código de tu aplicación e inténtalo nuevamente.'],
    anonymous:['Tu sesión terminó','Vuelve a iniciar sesión para continuar con la verificación.'],
    forbidden:['No es posible continuar','Solicita orientación a la institución para continuar con tu acceso.'],
    conflict:['La acción ya fue procesada','Si ya configuraste la verificación, usa tu aplicación desde el inicio de sesión. Para recuperar un autenticador, solicita ayuda institucional.'],
    'family-conflict':['Revisa el código o tu contraseña actual','Si ya registraste antes a otro hijo con este correo, ingresa tu misma contraseña actual para sumarlo. Si este código ya se utilizó, inicia sesión directamente.'],
    'rate-limited':['Espera un momento','Has realizado varios intentos. Podrás volver a intentarlo cuando termine la espera.'],
    offline:['La conexión se interrumpió','Revisa tu conexión y vuelve a intentarlo.'],
    unavailable:['El servicio no está disponible','Solicita ayuda a la institución o inténtalo más tarde.'],
    loading:['Procesando solicitud…',''],
    assisted:['Estamos para ayudarte','Comunícate con la institución para recibir orientación. La recuperación de un autenticador requiere verificación institucional.'],
    'not-received':['¿Aún no recibiste el correo?','Revisa correo no deseado. Si no lo encuentras, solicita ayuda a la institución.'],
  };
  function show(state) {
    const message = words[state] || words.unavailable;
    notice.hidden = false;
    notice.querySelector('[data-notice-title]').textContent = message[0];
    notice.querySelector('[data-notice-copy]').textContent = message[1];
    notice.dataset.loading = String(state === 'loading');
    notice.dataset.tone = ['success','accepted','loading','assisted','not-received'].includes(state) ? 'neutral' : 'error';
  }
  function clearSetup() {
    doc.getElementById('setup-secret').textContent = '';
    doc.getElementById('setup-details').hidden = true;
    env.clearTimeout(expiryTimer);
  }
  function setPasswordVisibility(input, button, visible) {
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-pressed',String(visible));
    button.setAttribute('aria-label',visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
    button.classList.toggle('is-visible',visible);
  }
  const passwordIds = ['new-password','confirm-password','reset-password','reset-confirm','family-password','family-confirm'];
  passwordIds.forEach(id => {
    const input = doc.getElementById(id);
    if (!input) return;
    input.dataset.passwordField = 'true';
    const wrapper = doc.createElement('div');
    wrapper.className = 'password-control';
    input.before(wrapper);
    wrapper.append(input);
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'password-toggle';
    button.setAttribute('aria-label','Mostrar contraseña');
    button.setAttribute('aria-pressed','false');
    button.setAttribute('aria-controls',id);
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18"/></svg>';
    wrapper.append(button);
    button.addEventListener('click',() => setPasswordVisibility(input,button,input.type === 'password'));
  });
  function clearInputs() {
    view.querySelectorAll('input[type="password"],input[data-password-field],input[inputmode="numeric"]').forEach(input => {
      input.value = '';
      if (input.dataset.passwordField) setPasswordVisibility(input,input.parentElement.querySelector('.password-toggle'),false);
    });
  }
  function guideFamilyActivation() {
    const narrow = env.matchMedia('(max-width: 800px)');
    const heading = view.querySelector('h1');
    const desktopIntro = view.querySelectorAll('[data-family-desktop]');
    const stepTitle = view.querySelector('[data-family-title]');
    const progress = view.querySelector('[data-family-progress]');
    const previous = form.querySelector('[data-family-back]');
    const submitLabel = form.querySelector('[data-family-next]');
    const assistance = view.querySelector('.assistance');
    const fields = [...form.querySelectorAll('[data-family-step]')].map(field => ({
      field,
      input: field.querySelector('input, select'),
      step: Number(field.dataset.familyStep),
    }));
    const rows = form.querySelectorAll('.field-row');
    const titles = ['Activación familiar', 'Tus datos', 'Tu cuenta'];
    const lastStep = titles.length - 1;
    let step = 0;

    view.closest('.portal').classList.add('family-activation');

    function render() {
      const guided = narrow.matches;
      desktopIntro.forEach(element => { element.hidden = guided; });
      stepTitle.hidden = !guided;
      progress.hidden = !guided;
      stepTitle.textContent = titles[step];
      [...progress.children].forEach((item, index) => {
        if (index === step) item.setAttribute('aria-current', 'step');
        else item.removeAttribute('aria-current');
      });
      fields.forEach(entry => { entry.field.hidden = guided && entry.step !== step; });
      rows.forEach(row => { row.hidden = [...row.children].every(field => field.hidden); });
      previous.hidden = !guided || step === 0;
      assistance.hidden = guided && step !== 0;
      submitLabel.textContent = guided && step < lastStep ? 'Continuar' : 'Activar cuenta familiar';
      form.noValidate = guided;
    }

    function moveTo(nextStep) {
      step = nextStep;
      notice.hidden = true;
      render();
      heading.focus({ preventScroll: true });
      env.scrollTo(0, 0);
    }

    previous.addEventListener('click', () => {
      if (!busy && narrow.matches && step > 0) moveTo(step - 1);
    });
    narrow.addEventListener('change', render);
    render();

    return () => {
      if (!narrow.matches) return form.reportValidity();
      // Earlier steps validate only visible fields. The final step rechecks the whole form.
      const invalid = fields.find(entry => (step === lastStep || entry.step === step) && !entry.input.validity.valid);
      if (invalid) {
        if (invalid.step !== step) moveTo(invalid.step);
        invalid.input.reportValidity();
        return false;
      }
      if (step === lastStep) return true;
      moveTo(step + 1);
      return false;
    };
  }
  function complete(result) {
    if (!alive) return;
    busy = false; primary.disabled = false;
    if (result.state === 'authenticated') { clearSetup(); env.location.replace('/workspace'); return; }
    const displayState = flow === 'family' && result.state === 'conflict' ? 'family-conflict' : result.state;
    show(displayState);
    if (['success','accepted'].includes(result.state)) {
      token = ''; clearSetup(); form.hidden = true;
      const link = doc.createElement('a'); link.href = '/login'; link.className = 'text-link result-link'; link.textContent = 'Volver al inicio de sesión';
      form.after(link);
    } else if (result.state === 'anonymous') {
      clearSetup(); primary.disabled = true;
    } else if (['expired','invalid'].includes(result.state) && ['invitation','reset'].includes(flow)) {
      token = ''; primary.disabled = true;
    } else if (result.state === 'rate-limited') {
      primary.disabled = true;
      retryTimer = env.setTimeout(() => { if (alive) primary.disabled = false; },result.retryAfter * 1000);
    }
    notice.scrollIntoView({block:'nearest'});
  }
  if (['invitation','reset'].includes(flow) && !token) { primary.disabled = true; show('expired'); }
  if (flow === 'family' && initialFamilyCode) {
    const codeInput = doc.getElementById('family-code');
    if (codeInput) codeInput.value = initialFamilyCode;
  }
  const reportValidity = flow === 'family' ? guideFamilyActivation() : () => form.reportValidity();
  if (flow === 'setup') {
    primary.disabled = true;
    const begin = doc.getElementById('setup-begin');
    begin.addEventListener('click',async () => {
      if (busy) return;
      busy = true; begin.disabled = true; clearSetup(); show('loading');
      const result = await api.setupMfa();
      if (!alive) return;
      busy = false; begin.disabled = false;
      if (result.state !== 'setup') { complete(result); primary.disabled = true; return; }
      doc.getElementById('setup-secret').textContent = result.secret;
      doc.getElementById('setup-expiry').textContent = 'Esta configuración vence en diez minutos como máximo. Confírmala con el código de tu aplicación.';
      doc.getElementById('setup-details').hidden = false;
      notice.hidden = true; primary.disabled = false; begin.hidden = true;
      expiryTimer = env.setTimeout(() => { if (alive) { clearSetup(); primary.disabled = true; begin.hidden = false; show('expired'); } },Math.min(600000,Date.parse(result.expiresAt) - Date.now()));
    });
  }
  view.querySelectorAll('[data-state]').forEach(button => button.addEventListener('click',() => { if (!busy) show(button.dataset.state); }));
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (busy || primary.disabled) return;
    if (!reportValidity()) return;
    let request;
    if (flow === 'invitation' || flow === 'reset') {
      const field = doc.getElementById(flow === 'invitation' ? 'new-password' : 'reset-password');
      const confirm = doc.getElementById(flow === 'invitation' ? 'confirm-password' : 'reset-confirm');
      if (field.value !== confirm.value) { show('invalid'); confirm.setAttribute('aria-invalid','true'); confirm.focus(); return; }
      confirm.removeAttribute('aria-invalid');
      request = flow === 'invitation' ? api.acceptInvite(token,field.value) : api.completeRecovery(token,field.value);
    } else if (flow === 'family') {
      const pwd = doc.getElementById('family-password');
      const confirm = doc.getElementById('family-confirm');
      if (pwd.value !== confirm.value) { show('invalid'); confirm.setAttribute('aria-invalid','true'); confirm.focus(); return; }
      confirm.removeAttribute('aria-invalid');
      request = api.redeemFamilyCode({
        code: doc.getElementById('family-code').value.trim().toUpperCase(),
        givenNames: doc.getElementById('family-given-names').value.trim(),
        familyNames: doc.getElementById('family-family-names').value.trim(),
        relationship: doc.getElementById('family-relationship').value,
        phone: doc.getElementById('family-phone').value.trim(),
        email: doc.getElementById('family-email').value.trim().toLowerCase(),
        password: pwd.value,
      });
    } else if (flow === 'recovery') request = api.requestRecovery(doc.getElementById('recovery-email').value.trim());
    else {
      const field = doc.getElementById(flow === 'setup' ? 'setup-code' : 'verification-code');
      if (!/^[0-9]{6}$/.test(field.value)) { show('invalid'); field.focus(); return; }
      request = api.verifyMfa(field.value);
    }
    busy = true; primary.disabled = true; clearInputs(); show('loading');
    complete(await request);
  });
  env.addEventListener('pagehide',() => { alive = false; token = ''; clearInputs(); clearSetup(); env.clearTimeout(retryTimer); });
  view.querySelector('h1').focus({ preventScroll: true });
})(globalThis);
