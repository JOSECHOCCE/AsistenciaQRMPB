/* Real identity transport; credentials are never persisted by this client. */
var SchoolLogin = (function () {
  'use strict';
  const roleLabels = { ADMIN:'Administración', TEACHER:'Docencia', CONTROL_STAFF:'Control de ingreso', GUARDIAN:'Familias' };
  function isSession(value) {
    return value && typeof value.accountId === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.accountId) &&
      Array.isArray(value.roles) && value.roles.every((role) => Object.hasOwn(roleLabels, role)) &&
      typeof value.mfaRequired === 'boolean' && typeof value.mfaVerified === 'boolean' &&
      typeof value.expiresAt === 'string' && Date.parse(value.expiresAt) > Date.now() &&
      Object.keys(value).every((key) => ['accountId','roles','mfaRequired','mfaVerified','expiresAt'].includes(key));
  }
  function createClient(fetcher) {
    async function request(path, body, mode) {
      let response;
      try {
        response = await fetcher('/api/v1/' + path, {
          method:body === undefined ? 'GET' : 'POST', credentials:'same-origin', cache:'no-store',
          headers:body === undefined ? { Accept:'application/json' } : { Accept:'application/json', 'Content-Type':'application/json' },
          ...(body === undefined ? {} : { body:JSON.stringify(body) }),
        });
      } catch { return { state:'offline' }; }
      if (response.status === 401 || response.status === 403) return { state:mode === 'me' || mode === 'logout' ? 'anonymous' : 'invalid' };
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        return { state:'rate-limited', retryAfter:Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds,86400) : 0 };
      }
      if (!response.ok) return { state:response.status === 422 ? 'validation' : 'unavailable' };
      let value;
      try { value = await response.json(); } catch { return { state:'unavailable' }; }
      if (mode === 'logout') return { state:value && value.status === 'OK' ? 'anonymous' : 'unavailable' };
      if (mode === 'mfa') return { state:value && value.status === 'OK' ? 'verified' : 'unavailable' };
      return isSession(value) ? { state:'authenticated', session:value } : { state:'unavailable' };
    }
    return {
      login:(email,password) => request('auth/login',{ email,password },'login'),
      me:() => request('me',undefined,'me'),
      logout:() => request('auth/logout',{},'logout'),
      verifyMfa:async (code) => {
        const result = await request('auth/mfa/verify',{ code },'mfa');
        if (result.state !== 'verified') return result;
        const current = await request('me',undefined,'me');
        return current.state === 'authenticated' && !current.session.mfaVerified ? { state:'unavailable' } : current;
      },
    };
  }

  function init(doc) {
    const api = createClient(window.fetch.bind(window));
    const form = doc.getElementById('preview-form');
    const email = doc.getElementById('email');
    const password = doc.getElementById('password');
    const submit = doc.getElementById('login-submit');
    let activeView = 'login', operation = 0, transition = 0, busy = false, hadSession = false;
    let retryTimer;
    const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function clearPassword() {
      password.value = '';
      password.type = 'password';
      const toggle = doc.getElementById('password-toggle');
      toggle.setAttribute('aria-pressed','false');
      toggle.setAttribute('aria-label','Mostrar contraseña');
    }
    const messages = {
      invalid:'No pudimos iniciar sesión. Revisa tus datos e inténtalo de nuevo.',
      validation:'Ingresa un correo válido y tu contraseña para continuar.',
      'rate-limited':'Has realizado varios intentos. Espera antes de volver a intentarlo.',
      offline:'No pudimos conectar. Revisa tu conexión e inténtalo de nuevo.',
      unavailable:'El acceso no está disponible temporalmente. Inténtalo más tarde.',
      expired:'Tu sesión terminó. Inicia sesión nuevamente para continuar.',
    };
    const notices = {
      invalid:{ title:'No pudimos iniciar sesión', description:'Revisa tu correo y contraseña. Puedes corregirlos y volver a intentarlo.', icon:'M9 9l6 6m0-6-6 6' },
      validation:{ title:'Revisa los datos del formulario', description:messages.validation, icon:'M12 7v6m0 4h.01' },
      'rate-limited':{ title:'Hagamos una pausa', description:'Se realizaron varios intentos. Espera unos minutos antes de volver a ingresar.', icon:'M12 7v5l3 2' },
      offline:{ title:'La conexión se interrumpió', description:'Revisa tu conexión a internet y vuelve a intentarlo cuando esté disponible.', icon:'M3 3l18 18M5 8a12 12 0 0 0-3 2m8-4a14 14 0 0 1 12 4M8 12a7 7 0 0 0-2 2m8-4a9 9 0 0 1 4 4M10 17a3 3 0 0 1 4 0m-2 3h.01', circle:false },
      loading:{ title:'Estamos verificando tu acceso', description:'Espera un momento. No necesitas volver a enviar el formulario.', icon:'M12 7v5l3 2', tone:'notice' },
      unavailable:{ title:'El acceso no está disponible', description:'Inténtalo de nuevo más tarde.', icon:'M12 7v6m0 4h.01' },
      expired:{ title:'Tu sesión terminó', description:'Inicia sesión nuevamente para continuar.', icon:'M12 7v5l3 2', tone:'notice' },
      closed:{ title:'Sesión cerrada', description:'La sesión se cerró.', icon:'M7 12l3 3 7-7', tone:'notice' },
    };
    function clearRetry() {
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
    function loginFeedback(state) {
      const notice = state ? notices[state] || notices.unavailable : null;
      const target = doc.getElementById('login-feedback');
      target.getAnimations().forEach((animation) => animation.cancel());
      target.hidden = !notice;
      target.dataset.state = state || '';
      target.dataset.tone = notice && notice.tone || 'error';
      form.dataset.state = state || '';
      doc.getElementById('login-feedback-title').textContent = notice ? notice.title : '';
      doc.getElementById('login-feedback-description').textContent = notice ? notice.description : '';
      doc.getElementById('login-feedback-icon').setAttribute('d',notice ? notice.icon : '');
      doc.getElementById('login-feedback-ring').setAttribute('display',notice && notice.circle !== false ? 'inline' : 'none');
      if (notice && !reduced()) target.animate([{ opacity:0 },{ opacity:1 }],{ duration:160 });
    }
    function feedback(id,text,tone) {
      const target = doc.getElementById(id);
      target.getAnimations().forEach((animation) => animation.cancel());
      target.textContent = text || '';
      target.dataset.tone = tone || 'error';
      if (text && !reduced()) target.animate([{ opacity:0 },{ opacity:1 }],{ duration:160 });
    }
    function loading(value) {
      busy = value;
      submit.disabled = value || retryTimer !== undefined;
      submit.dataset.loading = String(value);
      submit.querySelector('.button-label').textContent = value ? 'Verificando acceso…' : 'Iniciar sesión';
      form.setAttribute('aria-busy',String(value));
      loginFeedback(null);
      doc.querySelectorAll('[data-show-view]').forEach((button) => { button.disabled = value; });
    }
    async function showView(name) {
      if (activeView === name) return;
      const next = doc.querySelector('[data-view="' + name + '"]');
      const previous = doc.querySelector('[data-view="' + activeView + '"]');
      if (!next) return;
      const version = ++transition;
      previous.getAnimations().forEach((animation) => animation.cancel());
      if (!reduced()) {
        const exit = previous.animate([{ opacity:1 },{ opacity:0 }],{ duration:90,fill:'forwards' });
        await exit.finished.catch(() => {});
        if (version !== transition) return;
        exit.cancel();
      }
      if (version !== transition) return;
      previous.hidden = true;
      next.hidden = false;
      activeView = name;
      const heading = next.querySelector('.view-title');
      doc.querySelector('.access').setAttribute('aria-labelledby',heading.id);
      if (!reduced()) next.animate([{ opacity:0,transform:'translateX(7px)' },{ opacity:1,transform:'none' }],{ duration:200,easing:'cubic-bezier(0.16,1,0.3,1)' });
      heading.focus({ preventScroll:true });
    }
    async function render(result) {
      if (result.state === 'authenticated') {
        clearRetry();
        loginFeedback(null);
        hadSession = true;
        clearPassword();
        const pendingMfa = result.session.mfaRequired && !result.session.mfaVerified;
        if (!pendingMfa) {
          window.location.replace('/workspace');
          return;
        }
        doc.getElementById('session-title').textContent = pendingMfa ? 'Verificación adicional' : 'Sesión iniciada';
        doc.getElementById('session-message').textContent = pendingMfa
          ? 'Tu identidad fue verificada. Debes completar MFA antes de acceder a funciones protegidas.'
          : 'Tu identidad y los roles vigentes de tu cuenta fueron verificados por el servidor.';
        doc.getElementById('session-next-step').textContent = pendingMfa
          ? 'Ingresa el código de verificación adicional de tu aplicación de autenticación.'
          : 'El espacio de trabajo para tu contexto aún no está habilitado.';
        doc.getElementById('mfa-form').hidden = !pendingMfa;
        doc.getElementById('mfa-code').value = '';
        const list = doc.getElementById('session-roles');
        list.replaceChildren();
        result.session.roles.forEach((role) => { const item = doc.createElement('li'); item.textContent = roleLabels[role]; list.appendChild(item); });
        feedback('session-feedback','');
        await showView('session');
      } else if (result.state === 'anonymous') {
        clearRetry();
        loginFeedback(null);
        const expired = hadSession;
        hadSession = false;
        doc.getElementById('mfa-form').hidden = true;
        doc.getElementById('mfa-code').value = '';
        clearPassword();
        doc.getElementById('session-roles').replaceChildren();
        await showView('login');
        if (expired) loginFeedback('expired');
      } else {
        if (activeView === 'session') feedback('session-feedback',messages[result.state] || messages.unavailable);
        else {
          loginFeedback(result.state);
          submit.querySelector('.button-label').textContent = 'Volver a intentar';
          if (result.state === 'rate-limited' && result.retryAfter > 0) {
            clearRetry();
            const version = operation;
            submit.disabled = true;
            submit.querySelector('.button-label').textContent = 'Inténtalo más tarde';
            retryTimer = window.setTimeout(() => {
              if (version !== operation) return;
              retryTimer = undefined;
              submit.disabled = busy;
              submit.querySelector('.button-label').textContent = 'Volver a intentar';
            },result.retryAfter * 1000);
          }
        }
      }
    }
    form.addEventListener('submit',async (event) => {
      event.preventDefault();
      if (busy || retryTimer !== undefined) return;
      email.removeAttribute('aria-invalid'); password.removeAttribute('aria-invalid');
      loginFeedback(null);
      if (!email.value.trim() || !email.validity.valid || !password.value || password.value.length > 256) {
        const field = !email.value.trim() || !email.validity.valid ? email : password;
        field.setAttribute('aria-invalid','true'); loginFeedback('validation'); field.focus(); return;
      }
      const version = ++operation;
      loading(true);
      const request = api.login(email.value.trim(),password.value);
      clearPassword();
      const result = await request;
      if (version !== operation) return;
      loading(false);
      await render(result);
    });
    doc.getElementById('password-toggle').addEventListener('click',(event) => {
      const reveal = password.type === 'password';
      password.type = reveal ? 'text' : 'password';
      event.currentTarget.setAttribute('aria-pressed',String(reveal));
      event.currentTarget.setAttribute('aria-label',reveal ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
    doc.querySelectorAll('[data-show-view]').forEach((button) => button.addEventListener('click',() => {
      if (!busy) showView(button.dataset.showView);
    }));
    doc.getElementById('recovery-form').addEventListener('submit',(event) => {
      event.preventDefault();
      feedback('recovery-feedback','La recuperación aún no está habilitada. Solicita ayuda a la institución.','notice');
    });
    doc.getElementById('mfa-form').addEventListener('submit',async (event) => {
      event.preventDefault();
      if (busy) return;
      const field = doc.getElementById('mfa-code');
      const code = field.value.trim();
      if (!/^[0-9]{6}$/.test(code)) { feedback('session-feedback','Ingresa el código de 6 dígitos de tu aplicación.'); field.focus(); return; }
      const version = ++operation;
      const button = doc.getElementById('mfa-submit');
      const label = button.querySelector('.button-label');
      const mfaForm = event.currentTarget;
      busy = true; button.disabled = true; field.value = '';
      button.dataset.loading = 'true';
      mfaForm.setAttribute('aria-busy', 'true');
      if (label) label.textContent = 'Verificando código…';
      feedback('session-feedback', '');
      const result = await api.verifyMfa(code);
      if (version !== operation) return;
      busy = false; button.disabled = false;
      button.dataset.loading = 'false';
      mfaForm.setAttribute('aria-busy', 'false');
      if (label) label.textContent = 'Verificar y entrar';
      if (result.state === 'authenticated' || result.state === 'anonymous') { await render(result); return; }
      feedback('session-feedback',result.state === 'rate-limited' ? 'Espera antes de volver a intentar con un código nuevo.' : result.state === 'offline' ? messages.offline : result.state === 'unavailable' ? messages.unavailable : 'No pudimos verificar el código. Revisa tu aplicación e inténtalo nuevamente.');
      if (result.state === 'rate-limited' && result.retryAfter > 0) {
        clearRetry(); button.disabled = true;
        retryTimer = window.setTimeout(() => { if (version === operation) button.disabled = false; },result.retryAfter * 1000);
      }
    });
    doc.getElementById('logout-button').addEventListener('click',async (event) => {
      if (busy) return;
      const version = ++operation;
      const button = event.currentTarget;
      busy = true; button.disabled = true; button.textContent = 'Cerrando sesión…';
      const result = await api.logout();
      if (version !== operation) return;
      busy = false; button.disabled = false; button.textContent = 'Cerrar sesión';
      await render(result);
      if (result.state === 'anonymous') loginFeedback('closed');
    });
    const initial = ++operation;
    api.me().then((result) => { if (initial === operation) render(result); });
  }
  return { createClient,init };
})();
if (typeof document !== 'undefined' && document) SchoolLogin.init(document);
