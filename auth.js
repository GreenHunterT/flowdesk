// ── Guard: redirect logged-in users away from auth page ──────────────────────

async function redirectIfLoggedIn() {
  const session = await getSession();
  if (session) {
    window.location.href = 'dashboard.html';
  }
}

// ── Guard: redirect logged-out users away from protected pages ────────────────

async function requireAuth() {
  const session = await getSession();
  if (!session) {
    window.location.href = 'auth.html';
  }
  return session;
}

// ── Sign up ───────────────────────────────────────────────────────────────────

async function signUp(email, password, displayName) {
  const { data, error } = await db.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: displayName },
    },
  });
  if (error) throw error;
  return data;
}

// ── Sign in ───────────────────────────────────────────────────────────────────

async function signIn(email, password) {
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

// ── Google OAuth ──────────────────────────────────────────────────────────────

async function signInWithGoogle() {
  const { error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + '/dashboard.html',
    },
  });
  if (error) throw error;
}

// ── Sign out ──────────────────────────────────────────────────────────────────

async function signOut() {
  const { error } = await db.auth.signOut();
  if (error) throw error;
  window.location.href = 'index.html';
}

// ── Auth page bootstrap ───────────────────────────────────────────────────────

function initAuthPage() {
  redirectIfLoggedIn();

  const tabBtns = document.querySelectorAll('.tab-btn');
  const loginForm = document.getElementById('login-form');
  const signupForm = document.getElementById('signup-form');

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.dataset.tab;
      loginForm.classList.toggle('hidden', target !== 'login');
      signupForm.classList.toggle('hidden', target !== 'signup');
    });
  });

  // Login form
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const btn = loginForm.querySelector('button[type=submit]');
    const err = document.getElementById('login-error');
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      await signIn(email, password);
      window.location.href = 'dashboard.html';
    } catch (ex) {
      const raw = ex.message || '';
      if (raw.toLowerCase().includes('email not confirmed')) {
        err.textContent = 'Your email is not confirmed yet. Please open the confirmation email, click the link, then try signing in again.';
      } else {
        err.textContent = raw;
      }
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  });

  // Signup form
  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('signup-name').value.trim();
    const email = document.getElementById('signup-email').value.trim();
    const password = document.getElementById('signup-password').value;
    const btn = signupForm.querySelector('button[type=submit]');
    const err = document.getElementById('signup-error');
    const msg = document.getElementById('signup-msg');
    err.textContent = '';
    msg.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Creating account…';
    try {
      await signUp(email, password, name);
      msg.textContent = 'Account created. Check your email inbox and confirm your account before signing in.';
      signupForm.reset();
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create account';
    }
  });

  // Google button (only wired when present in the DOM)
  const googleBtn = document.getElementById('google-btn');
  if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
      try {
        await signInWithGoogle();
      } catch (ex) {
        document.getElementById('login-error').textContent = ex.message;
      }
    });
  }
}
