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
  const staticSessionKey = 'cuckoo-crm-authenticated-v1';
  const supabaseSessionKey = 'cuckoo-crm-supabase-session-v1';
  const supabaseUrl = 'https://peolrmtjvlgtvfoxxoxi.supabase.co';
  const supabasePublishableKey = 'sb_publishable_FiHrJrwhkJ6FUE7zoCfFJQ_HGezsuD0';
  const nativeStorage = window.localStorage;
  const oldState = {};
  for (let i = 0; i < nativeStorage.length; i += 1) {
    const key = nativeStorage.key(i);
    oldState[key] = nativeStorage.getItem(key);
  }

  let values = {};
  let writeQueue = Promise.resolve();
  let supabaseSession = null;

  function saveSupabaseSession(session) {
    supabaseSession = session;
    sessionStorage.setItem(supabaseSessionKey, JSON.stringify(session));
  }

  async function signInSupabase(loginId, password) {
    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: supabasePublishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: `${loginId.trim()}@crm.local`,
        password
      })
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error('Login ID or password is incorrect');
    }
    saveSupabaseSession(result);
    return result;
  }

  async function restoreSupabaseSession() {
    const saved = sessionStorage.getItem(supabaseSessionKey);
    if (!saved) throw new Error('Please sign in again');
    const session = JSON.parse(saved);
    if (session.expires_at * 1000 > Date.now() + 30000) {
      supabaseSession = session;
      return session;
    }
    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: supabasePublishableKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    });
    const refreshed = await response.json();
    if (!response.ok) {
      sessionStorage.removeItem(supabaseSessionKey);
      throw new Error('Your session expired. Please sign in again.');
    }
    saveSupabaseSession(refreshed);
    return refreshed;
  }

  async function playLoginSuccess(openCRM) {
    loginCard.hidden = true;
    loginSuccess.hidden = false;
    loginScreen.classList.add('login-screen--success');
    await new Promise(resolve => window.setTimeout(resolve, 1700));
    await openCRM();
  }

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

  function supabaseHeaders(accessToken, extra = {}) {
    return {
      apikey: supabasePublishableKey,
      Authorization: `Bearer ${accessToken}`,
      ...extra
    };
  }

  function showSyncError(error) {
    console.error(error);
    const toast = document.querySelector('.toast');
    if (!toast) return;
    toast.textContent = 'Cloud sync failed. Your latest change is saved in this browser only.';
    toast.classList.add('show');
    window.setTimeout(() => toast.classList.remove('show'), 5000);
  }

  async function supabaseRequest(path, options = {}) {
    const session = supabaseSession || await restoreSupabaseSession();
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: supabaseHeaders(session.access_token, options.headers)
    });
    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Cloud database request failed (${response.status}): ${message}`);
    }
    return response;
  }

  async function installSupabaseStorage() {
    const response = await supabaseRequest('crm_state?select=key,value');
    const rows = await response.json();
    const state = Object.fromEntries(rows.map(row => [row.key, row.value]));
    const missing = {};
    for (const [key, value] of Object.entries(oldState)) {
      let remoteIsEmpty = false;
      let localIsEmpty = false;
      try {
        const remoteValue = key in state ? JSON.parse(state[key]) : undefined;
        const localValue = JSON.parse(value);
        remoteIsEmpty = Array.isArray(remoteValue) && remoteValue.length === 0;
        localIsEmpty = Array.isArray(localValue) && localValue.length === 0;
      } catch {
        // Non-JSON CRM preferences still use the cloud value when present.
      }
      if (!(key in state) || (remoteIsEmpty && !localIsEmpty)) missing[key] = value;
    }
    if (Object.keys(missing).length) {
      await upsertSupabaseState(missing);
      Object.assign(state, missing);
    }
    values = { ...state };
    for (const [key, value] of Object.entries(state)) nativeStorage.setItem(key, value);

    const storage = {
      get length() { return Object.keys(values).length; },
      key(index) { return Object.keys(values)[index] ?? null; },
      getItem(key) { return Object.prototype.hasOwnProperty.call(values, String(key)) ? values[String(key)] : null; },
      setItem(key, value) {
        const name = String(key);
        const content = String(value);
        values[name] = content;
        nativeStorage.setItem(name, content);
        writeQueue = writeQueue
          .then(() => upsertSupabaseState({ [name]: content }))
          .catch(showSyncError);
      },
      removeItem(key) {
        const name = String(key);
        delete values[name];
        nativeStorage.removeItem(name);
        writeQueue = writeQueue
          .then(() => supabaseRequest(`crm_state?key=eq.${encodeURIComponent(name)}`, { method: 'DELETE' }))
          .catch(showSyncError);
      },
      clear() {
        const keys = Object.keys(values);
        values = {};
        keys.forEach(key => nativeStorage.removeItem(key));
        writeQueue = writeQueue
          .then(() => Promise.all(keys.map(key => supabaseRequest(
            `crm_state?key=eq.${encodeURIComponent(key)}`,
            { method: 'DELETE' }
          ))))
          .catch(showSyncError);
      }
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  }

  async function upsertSupabaseState(state) {
    const updatedAt = new Date().toISOString();
    const session = supabaseSession || await restoreSupabaseSession();
    const rows = Object.entries(state).map(([key, value]) => ({
      key,
      value,
      owner_id: session.user.id,
      updated_at: updatedAt
    }));
    if (!rows.length) return;
    await supabaseRequest('crm_state?on_conflict=key', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify(rows)
    });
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

  function enterStaticCRM(animate = false) {
    logoutButton.hidden = false;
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

  async function checkSession() {
    if (isStaticHost) {
      if (sessionStorage.getItem(staticSessionKey) === 'yes') {
        try {
          await restoreSupabaseSession();
          await installSupabaseStorage();
          enterStaticCRM();
        } catch (error) {
          sessionStorage.removeItem(staticSessionKey);
          showLogin(error.message);
        }
      } else {
        showLogin();
      }
      return;
    }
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
      if (isStaticHost) {
        await signInSupabase(String(data.loginId || ''), String(data.password || ''));
        await installSupabaseStorage();
        sessionStorage.setItem(staticSessionKey, 'yes');
        await playLoginSuccess(() => enterStaticCRM(true));
      } else {
        const response = await fetch('/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Sign in failed');
        await playLoginSuccess(() => enterCRM(true));
      }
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
    if (isStaticHost) {
      if (supabaseSession?.access_token) {
        await fetch(`${supabaseUrl}/auth/v1/logout`, {
          method: 'POST',
          headers: supabaseHeaders(supabaseSession.access_token)
        });
      }
      sessionStorage.removeItem(staticSessionKey);
      sessionStorage.removeItem(supabaseSessionKey);
      window.location.reload();
      return;
    }
    await fetch('/api/logout', { method: 'POST' });
    window.location.reload();
  });

  checkSession().catch(error => showLogin(`${error.message}. Please start the CRM server and refresh.`));
})();
