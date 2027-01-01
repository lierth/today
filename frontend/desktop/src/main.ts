import { mount } from 'svelte';
import App from './App.svelte';
import Onboarding from './routes/Onboarding.svelte';
import Settings from './routes/Settings.svelte';
import '@today/shared/tokens.css';
import './app.css';

// Three windows share one bundle: mygo serves index.html for any path without an
// extension, so the path picks which window this is. The panel sizes itself to
// its content (FitContent); settings and onboarding are standalone windows.
const page = window.location.pathname.replace(/\/index\.html$/, '');
const target = document.getElementById('app')!;

// Tell the stylesheet which window mode this is before the app paints.
if (page === '/settings') document.documentElement.dataset.window = 'settings';
else if (page === '/onboarding') document.documentElement.dataset.window = 'onboarding';

const Root = page === '/settings' ? Settings : page === '/onboarding' ? Onboarding : App;
const app = mount(Root, { target });

export default app;
