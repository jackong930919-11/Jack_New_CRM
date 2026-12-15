(() => {
  const loginScreen = document.getElementById('login-screen');
  const appShell = document.querySelector('.app-shell');
  const loginForm = document.getElementById('login-form');
  const loginCard = document.querySelector('.login-card');
  const loginSuccess = document.getElementById('login-success');
  const loginError = document.getElementById('login-error');
  const submit = document.getElementById('login-submit');
  const logoutButton = document.getElementById('logout-button');
  const isStaticHost = window.location.hostname.endsWith('github.io');
  const nativeStorage = window.localStorage;
  const oldState = {};
  for (let i = 0; i < nativeStorage.length; i += 1) {
    const key = nativeStorage.key(i);
    oldState[key] = nativeStorage.getItem(key);
  }

  let values = {};
  let writeQueue = Promise.resolve();
  function showLogin(message = '') {
    appShell.hidden = true;
    loginScreen.hidden = false;
    loginScreen.classList.remove('login-screen--success', 'login-screen--leaving');
    loginCard.hidden = false;
    loginSuccess.hidden = true;
    loginError.textContent = message;
    document.getElementById('login-id').focus();
  }

  function installDatabaseStorage(state) {
    values = { ...state };
    const storage = {
      get length() { return Object.keys(values).length; },
      key(index) { return Object.keys(values)[index] ?? null; },
      getItem(key) { return Object.prototype.hasOwnProperty.call(values, String(key)) ? values[String(key)] : null; },
      setItem(key, value) {
        const name = String(key);
        const content = String(value);
        values[name] = content;
        writeQueue = writeQueue.then(() => fetch('/api/state', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [name]: content })
        })).then(response => {
          if (!response.ok) throw new Error('Could not save CRM data');
        }).catch(error => console.error(error));
      },
      removeItem(key) {
        const name = String(key);
        delete values[name];
        writeQueue = writeQueue.then(() => fetch('/api/state', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ __delete: [name] })
        })).then(response => {
          if (!response.ok) throw new Error('Could not update CRM data');
        }).catch(error => console.error(error));
      },
      clear() {
        const keys = Object.keys(values);
        values = {};
        writeQueue = writeQueue.then(() => fetch('/api/state', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ __delete: keys })
        })).then(response => {
          if (!response.ok) throw new Error('Could not clear CRM data');
        }).catch(error => console.error(error));
      }
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  }

  function loadApp() {
    if (document.getElementById('app-script')) return;
    const script = document.createElement('script');
    script.id = 'app-script';
    script.src = 'app.js';
    document.body.appendChild(script);
  }

  async function enterCRM(animate = false) {
    const response = await fetch('/api/state');
    if (!response.ok) throw new Error('Unable to load your CRM database');
    const state = await response.json();
    const missing = {};
    for (const [key, value] of Object.entries(oldState)) {
      if (!(key in state)) missing[key] = value;
    }
    if (Object.keys(missing).length) {
      const migrate = await fetch('/api/state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(missing)
      });
      if (!migrate.ok) throw new Error('Could not migrate the existing browser data');
      Object.assign(state, missing);
    }
    installDatabaseStorage(state);
    loginScreen.hidden = false;
    loginScreen.classList.toggle('login-screen--leaving', animate);
    appShell.hidden = false;
    appShell.classList.toggle('app-shell--entering', animate);
    if (animate) {
      requestAnimationFrame(() => requestAnimationFrame(() => appShell.classList.remove('app-shell--entering')));
      window.setTimeout(() => {
        loginScreen.hidden = true;
        loginScreen.classList.remove('login-screen--leaving', 'login-screen--success');
      }, 480);
    } else {
      loginScreen.hidden = true;
    }
    loadApp();
  }

  function enterStaticCRM() {
    loginScreen.hidden = true;
    appShell.hidden = false;
    logoutButton.hidden = true;
    loadApp();
  }

  async function checkSession() {
    const response = await fetch('/api/status');
    const result = await response.json();
    if (result.authenticated) await enterCRM();
    else showLogin();
  }

  loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    loginError.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Signing in…';
    const data = Object.fromEntries(new FormData(loginForm).entries());
    try {
      const response = await fetch('/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Sign in failed');
      loginCard.hidden = true;
      loginSuccess.hidden = false;
      loginScreen.classList.add('login-screen--success');
      await new Promise(resolve => window.setTimeout(resolve, 1700));
      await enterCRM(true);
    } catch (error) {
      loginScreen.classList.remove('login-screen--success');
      loginCard.hidden = false;
      loginSuccess.hidden = true;
      loginError.textContent = error.message || 'Unable to sign in. Please try again.';
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  });

  logoutButton.addEventListener('click', async () => {
    await writeQueue;
    await fetch('/api/logout', { method: 'POST' });
    window.location.reload();
  });

  checkSession().catch(error => {
    if (isStaticHost) {
      enterStaticCRM();
      return;
    }
    showLogin(`${error.message}. Please start the CRM server and refresh.`);
  });
})();
