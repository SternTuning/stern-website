// Offline regression tests for the UI. No browser, network or GPU needed:
//   node --test tests/ui-regressions.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { afterEach, mock, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const ts = require('typescript');

// Load the app's TypeScript as CommonJS so every module shares one copy of react and three.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const isLocal = specifier.startsWith('@/') || specifier.startsWith('.');
    if (isLocal && context.parentURL && !context.parentURL.includes('node_modules')) {
      const base = specifier.startsWith('@/')
        ? path.join(root, specifier.slice(2))
        : path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      const file = [base, `${base}.tsx`, `${base}.ts`].find((f) => path.extname(f) && existsSync(f));
      if (file) return { url: pathToFileURL(file).href, format: 'commonjs', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'commonjs', source: '', shortCircuit: true };
    if (!/\.tsx?$/.test(url)) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    return { format: 'commonjs', source: outputText, shortCircuit: true };
  },
});

function stubModule(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports: { __esModule: true, ...exports } };
}

const React = require('react');
const THREE = require('three');
const { renderToStaticMarkup } = require('react-dom/server');

// Stand-in for drei's loaders: like the real ones, a result or a failure stays cached until cleared.
const network = new Map();
const cache = new Map();
function load(url) {
  if (!cache.has(url)) cache.set(url, network.get(url));
  const asset = cache.get(url);
  if (asset instanceof Error) throw asset;
  return asset;
}
const useGLTF = Object.assign((url) => load(url), {
  preload() {},
  clear: (url) => cache.delete(url),
});
const useEnvironment = Object.assign(({ preset }) => load(preset), {
  clear: ({ preset }) => cache.delete(preset),
});
function Environment({ preset, map }) {
  const texture = map ?? load(preset);
  return React.createElement('group', { name: 'environment', userData: { texture } });
}

function DynamicComponent() {
  return null;
}

stubModule('@react-three/drei', { useGLTF, useEnvironment, Environment });
stubModule('next/dynamic', { default: () => DynamicComponent });
stubModule('next/font/google', { Inter: () => ({ variable: 'inter' }) });
stubModule('next/link', { default: (props) => React.createElement('a', props) });

const requireApp = (file) => require(path.join(root, file));

const PAGES = {
  '/': 'app/page.tsx',
  '/about': 'app/about/page.tsx',
  '/compatibility': 'app/compatibility/page.tsx',
  '/early-access': 'app/early-access/page.tsx',
  '/features': 'app/features/page.tsx',
};

function renderPage(route) {
  const { default: RootLayout } = requireApp('app/layout.tsx');
  const { default: Page } = requireApp(PAGES[route]);
  return renderToStaticMarkup(React.createElement(RootLayout, null, React.createElement(Page)));
}

function findAll(node, match, found = []) {
  if (Array.isArray(node)) node.forEach((child) => findAll(child, match, found));
  else if (React.isValidElement(node)) {
    if (match(node)) found.push(node);
    findAll(node.props.children, match, found);
  }
  return found;
}

// React 19 passes ref as a prop; React 18 keeps it on the element.
const refOf = (element) => (React.version.startsWith('18.') ? element.ref : element.props.ref);

/** Runs one component with minimal hooks, so handlers and effects can be driven without a DOM. */
function mount(Component) {
  const slots = [];
  let cursor = 0;
  let effects = [];
  const memo = (value, deps) => {
    const i = cursor++;
    const changed = !slots[i] || !deps || deps.some((dep, k) => !Object.is(dep, slots[i].deps[k]));
    if (changed) slots[i] = { value, deps };
    return { value: slots[i].value, changed };
  };
  const hooks = {
    useState(initial) {
      const i = cursor++;
      slots[i] ??= { value: initial };
      const slot = slots[i];
      const set = (next) => {
        slot.value = typeof next === 'function' ? next(slot.value) : next;
      };
      return [slot.value, set];
    },
    useRef(initial) {
      const i = cursor++;
      slots[i] ??= { current: initial };
      return slots[i];
    },
    useCallback: (fn, deps) => memo(fn, deps).value,
    useEffect(fn, deps) {
      if (memo(fn, deps).changed) effects.push(fn);
    },
  };
  return {
    render() {
      cursor = 0;
      effects = [];
      const patched = Object.entries(hooks).map(([name, fn]) => mock.method(React, name, fn));
      let tree;
      try {
        tree = Component({});
      } finally {
        patched.forEach((patch) => patch.mock.restore());
      }
      for (const element of findAll(tree, (el) => typeof el.type === 'string')) {
        const ref = refOf(element);
        if (ref) ref.current ??= new EventTarget();
      }
      effects.forEach((effect) => effect());
      return tree;
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  network.clear();
  cache.clear();
});

test('every page has its own title and a canonical URL for its own route', () => {
  const titles = new Set();
  for (const [route, file] of Object.entries(PAGES)) {
    const { metadata } = requireApp(file);
    assert.equal(metadata?.alternates?.canonical, route);
    titles.add(metadata.title ?? 'site default');
  }
  assert.equal(titles.size, Object.keys(PAGES).length);
});

test('only the home page downloads the car model', () => {
  for (const route of Object.keys(PAGES)) {
    assert.equal(renderPage(route).includes('.glb'), route === '/', route);
  }
});

test('every link has an accessible name', () => {
  for (const route of Object.keys(PAGES)) {
    for (const [link, attributes, content] of renderPage(route).matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs)) {
      const text = content.replace(/<[^>]*>/g, '').trim();
      assert.ok(text || /aria-label="[^"]+"/.test(attributes), `${route}: ${link}`);
    }
  }
});

test('public SVGs are well-formed enough to decode', async () => {
  const sharp = require('sharp');
  for (const file of readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.svg'))) {
    await assert.doesNotReject(sharp(path.join(root, 'public', file)).png().toBuffer(), file);
  }
});

function mountWaitlistForm() {
  const view = mount(requireApp('components/ui/WaitlistForm.tsx').WaitlistForm);
  const one = (type) => findAll(view.render(), (el) => el.type === type)[0];
  one('input').props.onChange({ target: { value: 'driver@example.com' } });
  return { view, one, submit: () => one('form').props.onSubmit({ preventDefault() {} }) };
}

test('waitlist: repeated submits while a request is pending send one request', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fetchMock = mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const { submit, one } = mountWaitlistForm();
  const { onSubmit } = one('form').props;
  onSubmit({ preventDefault() {} });
  onSubmit({ preventDefault() {} }); // same render: the pending state is not visible yet
  submit();
  await flush();
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('waitlist: a failed request is announced and can be retried', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response('<html>', { status: 502 }));
  const { view, submit } = mountWaitlistForm();
  await submit();
  const [alert] = findAll(view.render(), (el) => el.props.role === 'alert');
  assert.equal(alert?.props.children, 'Something went wrong');
  await submit();
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('waitlist: a request that never answers ends in an error instead of locking the form', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  mock.method(globalThis, 'fetch', (_url, { signal }) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    })
  );
  const { view, submit } = mountWaitlistForm();
  submit();
  mock.timers.tick(60_000);
  await flush();
  assert.equal(findAll(view.render(), (el) => el.props.role === 'alert').length, 1);
});

test('waitlist: the email field is labelled and success lands in an existing live region', async () => {
  mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }, { status: 201 }));
  const { view, one, submit } = mountWaitlistForm();
  assert.ok(one('label'), 'the email field has no label');
  assert.equal(one('label').props.htmlFor, one('input').props.id);
  const status = () => findAll(view.render(), (el) => el.props.role === 'status')[0];
  assert.ok(status(), 'the live region must exist before the message does');
  await submit();
  assert.match(renderToStaticMarkup(status()), /be in touch/);
});

function mountHeroCanvas(t) {
  let observe;
  const window = Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 800, scrollY: 0 });
  class IntersectionObserver {
    constructor(callback) {
      observe = callback;
    }
    observe() {}
    disconnect() {}
  }
  Object.assign(globalThis, { window, IntersectionObserver });
  t.after(() => {
    delete globalThis.window;
    delete globalThis.IntersectionObserver;
  });
  const view = mount(requireApp('components/HeroCanvas.tsx').HeroCanvas);
  for (let i = 0; i < 3; i++) view.render(); // mounted, then canvas loaded, then effects settled
  const showroom = () => findAll(view.render(), (el) => el.type === DynamicComponent)[0];
  assert.ok(showroom(), 'the showroom should be rendered');
  return { view, showroom, observe: (entries) => observe(entries) };
}

test('hero: the newest intersection entry decides whether the canvas renders', (t) => {
  const { showroom, observe } = mountHeroCanvas(t);
  observe([{ isIntersecting: false }, { isIntersecting: true }]);
  assert.equal(showroom().props.isInView, true);
  observe([{ isIntersecting: true }, { isIntersecting: false }]);
  assert.equal(showroom().props.isInView, false);
});

test('hero: a lost WebGL context shows the fallback until it is restored', (t) => {
  const { HeroMobileFallback } = requireApp('components/HeroMobileFallback.tsx');
  const { view } = mountHeroCanvas(t);
  const fallbacks = () => findAll(view.render(), (el) => el.type === HeroMobileFallback).length;
  const [sticky] = findAll(view.render(), (el) => /\bsticky\b/.test(el.props.className ?? ''));
  const canvasParent = refOf(sticky).current;
  assert.equal(fallbacks(), 0);
  canvasParent.dispatchEvent(new Event('webglcontextlost'));
  assert.equal(fallbacks(), 1);
  canvasParent.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(fallbacks(), 0);
});

const fiber = require('@react-three/fiber');
const act = React.act ?? fiber.act;
const MODEL = '/models/car.glb';

/** Renders the car and its lighting with the real R3F reconciler and a renderer that draws nothing. */
async function mountScene(t) {
  const { CarModel } = requireApp('components/three/CarModel.tsx');
  const { Lighting } = requireApp('components/three/Lighting.tsx');
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
  t.after(() => Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame }));

  fiber.extend(THREE);
  const canvas = Object.assign(new EventTarget(), { width: 1280, height: 800, style: {} });
  const gl = {
    domElement: canvas,
    shadowMap: {},
    xr: new EventTarget(),
    render() {},
    setPixelRatio() {},
    setSize() {},
  };
  const reactRoot = fiber.createRoot(canvas);
  const size = { width: 1280, height: 800, top: 0, left: 0 };
  await reactRoot.configure({ gl: () => gl, size, frameloop: 'never' });
  let store;
  try {
    await act(async () => {
      store = reactRoot.render(
        React.createElement(React.Fragment, null,
          React.createElement(Lighting),
          React.createElement(CarModel, { modelUrl: MODEL }))
      );
    });
  } catch {
    // An error that escapes the scene is asserted through what is left in it.
  }
  return {
    has: (name) => Boolean(store.getState().scene.getObjectByName(name)),
    unmount: () => act(async () => reactRoot.unmount()),
  };
}

function makeCar() {
  const map = new THREE.Texture();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map }));
  mesh.name = 'car';
  return { gltf: { scene: new THREE.Group().add(mesh) }, resources: [mesh.geometry, mesh.material, map] };
}

test('scene: the car still renders when the environment map cannot be loaded', async (t) => {
  network.set(MODEL, makeCar().gltf);
  network.set('night', new Error('CDN down'));
  const scene = await mountScene(t);
  assert.ok(scene.has('car'));
  await scene.unmount();

  network.set('night', new THREE.Texture());
  const revisit = await mountScene(t);
  assert.ok(revisit.has('environment'), 'the next visit should try the environment map again');
  await revisit.unmount();
});

test('scene: a model that failed to load is fetched again on the next visit', async (t) => {
  network.set('night', new THREE.Texture());
  network.set(MODEL, new Error('offline'));
  const scene = await mountScene(t);
  assert.ok(!scene.has('car'));
  await scene.unmount();

  network.set(MODEL, makeCar().gltf);
  const revisit = await mountScene(t);
  assert.ok(revisit.has('car'));
  await revisit.unmount();
});

test('scene: leaving the page releases the GPU resources of cached assets', async (t) => {
  const { gltf, resources } = makeCar();
  const environment = new THREE.Texture();
  network.set(MODEL, gltf);
  network.set('night', environment);
  const pending = new Set([...resources, environment]);
  for (const resource of pending) resource.addEventListener('dispose', () => pending.delete(resource));
  const scene = await mountScene(t);
  assert.ok(scene.has('car') && scene.has('environment'));
  await scene.unmount();
  assert.deepEqual([...pending].map((resource) => resource.type ?? resource.constructor.name), []);
});
