import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

describe('TAL-170: Migración Inicial a PWA (Manifest y Criterios Básicos)', () => {
  const manifestPath = path.join(rootDir, 'public', 'manifest.json');
  const indexPath = path.join(rootDir, 'index.html');
  const viteConfigPath = path.join(rootDir, 'vite.config.js');

  // -------------------------------------------------------------------------
  // Criterio a: Lighthouse aprueba los criterios PWA básicos
  // -------------------------------------------------------------------------
  test('Criterio a: manifest.json existe y cuenta con la estructura fundamental de PWA', () => {
    assert.ok(fs.existsSync(manifestPath), 'public/manifest.json debe existir');

    const content = fs.readFileSync(manifestPath, 'utf8');
    const manifest = JSON.parse(content);

    assert.ok(manifest.name, 'Debe incluir la propiedad "name"');
    assert.equal(manifest.name, 'InfraManager - Gestión de Infraestructura TI');

    assert.ok(manifest.short_name, 'Debe incluir la propiedad "short_name"');
    assert.equal(manifest.short_name, 'InfraManager');

    assert.ok(manifest.start_url, 'Debe incluir "start_url"');
    assert.equal(manifest.start_url, '/');

    assert.equal(manifest.display, 'standalone', 'El modo "display" debe ser "standalone" para emular app nativa');
    assert.equal(manifest.theme_color, '#003366', 'El theme_color debe coincidir con el color institucional');
    assert.equal(manifest.background_color, '#ffffff', 'Debe especificar background_color');
    assert.equal(manifest.orientation, 'portrait-primary', 'Debe especificar orientación portrait');
    assert.equal(manifest.lang, 'es', 'Debe declarar idioma en español');
  });

  test('Criterio a: manifest.json declara íconos requeridos (192x192, 512x512 y maskable)', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.ok(Array.isArray(manifest.icons), 'manifest.icons debe ser un arreglo');
    assert.ok(manifest.icons.length >= 2, 'Debe declarar al menos 2 íconos para cumplir criterios PWA');

    const icon192 = manifest.icons.find((i) => i.sizes === '192x192' && (!i.purpose || i.purpose === 'any'));
    assert.ok(icon192, 'Debe incluir ícono 192x192 para any');
    assert.equal(icon192.type, 'image/png');

    const icon512 = manifest.icons.find((i) => i.sizes === '512x512' && (!i.purpose || i.purpose === 'any'));
    assert.ok(icon512, 'Debe incluir ícono 512x512 para any');
    assert.equal(icon512.type, 'image/png');

    const iconMaskable = manifest.icons.find((i) => i.purpose === 'maskable');
    assert.ok(iconMaskable, 'Debe incluir al menos un ícono con purpose="maskable" para Android adaptive icons');
  });

  test('Criterio a: Los archivos físicos de íconos existen en public/ y son PNG válidos', () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const requiredIcons = [
      'pwa-192x192.png',
      'pwa-512x512.png',
      'pwa-maskable-192x192.png',
      'pwa-maskable-512x512.png',
      'apple-touch-icon.png',
    ];

    for (const iconFile of requiredIcons) {
      const fullPath = path.join(rootDir, 'public', iconFile);
      assert.ok(fs.existsSync(fullPath), `El archivo ${iconFile} debe existir físicamente en public/`);

      const buffer = fs.readFileSync(fullPath);
      assert.ok(buffer.length > 500, `El archivo ${iconFile} debe tener un tamaño válido (> 500 bytes)`);
      assert.deepEqual(
        buffer.subarray(0, 8),
        pngHeader,
        `El archivo ${iconFile} debe tener la cabecera mágica oficial de PNG`,
      );
    }
  });

  test('Criterio a: index.html contiene todas las etiquetas meta y enlaces requeridos por Lighthouse', () => {
    assert.ok(fs.existsSync(indexPath), 'index.html debe existir');
    const html = fs.readFileSync(indexPath, 'utf8');

    assert.ok(
      !html.includes('<link rel="manifest"'),
      'El <link rel="manifest"> lo inyecta vite-plugin-pwa; declararlo a mano genera un duplicado en dist/index.html',
    );
    assert.ok(html.includes('<meta name="theme-color" content="#003366"'), 'Debe definir theme-color institucional');
    assert.ok(html.includes('<meta name="apple-mobile-web-app-capable" content="yes"'), 'Debe habilitar modo web app en iOS');
    assert.ok(html.includes('<meta name="apple-mobile-web-app-title" content="InfraManager"'), 'Debe definir título para iOS');
    assert.ok(html.includes('<link rel="apple-touch-icon" href="/apple-touch-icon.png"'), 'Debe enlazar apple-touch-icon');
    assert.ok(html.includes('name="viewport"'), 'Debe incluir viewport para responsividad');
  });

  test('Criterio a: vite.config.js integra VitePWA para Service Worker y precaching', () => {
    const viteConfig = fs.readFileSync(viteConfigPath, 'utf8');

    assert.ok(viteConfig.includes("import { VitePWA } from 'vite-plugin-pwa'"), 'Debe importar VitePWA');
    assert.ok(viteConfig.includes('VitePWA({'), 'Debe configurar el plugin VitePWA');
    assert.ok(viteConfig.includes("manifestFilename: 'manifest.json'"), 'Debe configurar manifestFilename como manifest.json');
    assert.ok(viteConfig.includes("registerType: 'autoUpdate'"), 'Debe configurar autoUpdate para Service Worker');
    assert.ok(viteConfig.includes("display: 'standalone'"), 'Debe configurar display standalone en el plugin');
  });

  // -------------------------------------------------------------------------
  // Criterio b: Flujos de instalación PWA (Lógica y Banner Interactivo TAL-197)
  // -------------------------------------------------------------------------
  test('Criterio b: Componente PWAInstallPrompt gestiona eventos de instalación y persistencia de 7 días', () => {
    const componentPath = path.join(rootDir, 'src', 'components', 'PWAInstallPrompt.jsx');
    assert.ok(fs.existsSync(componentPath), 'PWAInstallPrompt.jsx debe existir en src/components/');

    const code = fs.readFileSync(componentPath, 'utf8');

    assert.ok(code.includes('beforeinstallprompt'), 'Debe capturar el evento nativo beforeinstallprompt');
    assert.ok(code.includes('appinstalled'), 'Debe escuchar el evento appinstalled');
    assert.ok(code.includes('display-mode: standalone'), 'Debe detectar si ya se encuentra instalada');
    assert.ok(code.includes('iPhone|iPad|iPod'), 'Debe incluir soporte y guía adaptativa para iOS');
    assert.ok(code.includes('localStorage'), 'Debe persistir en localStorage');
    assert.ok(code.includes('PWAInstallBanner'), 'Debe modularizar e integrar PWAInstallBanner');
  });

  test('TAL-197: Componente PWAInstallBanner renderiza beneficios y botones de instalación y postergación', () => {
    const bannerPath = path.join(rootDir, 'src', 'components', 'PWAInstallBanner.jsx');
    assert.ok(fs.existsSync(bannerPath), 'PWAInstallBanner.jsx debe existir en src/components/');

    const bannerCode = fs.readFileSync(bannerPath, 'utf8');

    assert.ok(bannerCode.includes('btn-pwa-install'), 'Debe contener el botón interactivo de instalación');
    assert.ok(bannerCode.includes('Acceso más rápido') && bannerCode.includes('sin conexión'), 'Debe detallar los beneficios institucionales');
    assert.ok(bannerCode.includes('Instalar Ahora'), 'Debe contener el botón Instalar Ahora');
    assert.ok(bannerCode.includes('Más tarde'), 'Debe contener el botón Más tarde');
    assert.ok(bannerCode.includes('role="banner"'), 'Debe implementar el rol accesible banner');
  });

  test('Criterio b: App.jsx integra globalmente el componente PWAInstallPrompt', () => {
    const appPath = path.join(rootDir, 'src', 'App.jsx');
    const appCode = fs.readFileSync(appPath, 'utf8');

    assert.ok(appCode.includes("import PWAInstallPrompt from './components/PWAInstallPrompt'"), 'App.jsx debe importar PWAInstallPrompt');
    assert.ok(appCode.includes('<PWAInstallPrompt />'), 'App.jsx debe renderizar <PWAInstallPrompt />');
  });

  test('Criterio b: Layout.jsx integra opción de instalación de PWA en el menú', () => {
    const layoutPath = path.join(rootDir, 'src', 'components', 'Layout.jsx');
    const layoutCode = fs.readFileSync(layoutPath, 'utf8');

    assert.ok(layoutCode.includes('pwa-install-trigger'), 'Layout.jsx debe incluir disparador de instalación');
    assert.ok(layoutCode.includes('Instalar App'), 'Layout.jsx debe mostrar la acción de instalar app');
  });

  test('TAL-203: robots.txt existe en public/ y sw.js deduplica el manifiesto de precaché', () => {
    const robotsPath = path.join(rootDir, 'public', 'robots.txt');
    assert.ok(fs.existsSync(robotsPath), 'public/robots.txt debe existir para cumplir SEO en Lighthouse');
    const robots = fs.readFileSync(robotsPath, 'utf8');
    assert.match(robots, /User-agent:/i);
    assert.match(robots, /Allow:\s*\//i);

    const swCode = fs.readFileSync(path.join(rootDir, 'src', 'sw.js'), 'utf8');
    assert.ok(swCode.includes('new Set('), 'sw.js debe deduplicar urlsPrecache para evitar errores en Cache.addAll()');
    assert.ok(
      swCode.includes("includes('text/html')"),
      'sw.js debe impedir cachear respuestas HTML de fallback como chunks JS',
    );
    assert.ok(
      swCode.includes('EXTENSIONES_ESTATICAS_NO_SPA'),
      'sw.js no debe interceptar archivos estáticos como /robots.txt con el fallback SPA',
    );
  });

  test('TAL-203: Precaché completo de assets, CSP limpio, sin framer-motion y ErrorBoundary resiliente a chunks', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    assert.equal(
      pkg.dependencies?.['framer-motion'],
      undefined,
      'framer-motion no utilizado no debe figurar en dependencies',
    );

    const html = fs.readFileSync(indexPath, 'utf8');
    assert.equal(html.includes('onload='), false, 'index.html no debe usar atributos inline onload incompatibles con CSP');

    const viteConfig = fs.readFileSync(viteConfigPath, 'utf8');
    assert.ok(viteConfig.includes("'assets/*.{js,css}'"), 'vite.config.js debe precachear todos los chunks JS/CSS del App Shell y rutas');
    assert.ok(viteConfig.includes("'**/*.map'"), 'vite.config.js debe excluir archivos .map del precaché');

    const ebCode = fs.readFileSync(path.join(rootDir, 'src', 'components', 'ErrorBoundary.jsx'), 'utf8');
    assert.ok(ebCode.includes('ChunkLoadError'), 'ErrorBoundary debe detectar fallos de carga de chunks lazy');
    assert.ok(ebCode.includes('window.location.reload()'), 'ErrorBoundary debe recargar limpiamente ante chunks desactualizados');

    const appCode = fs.readFileSync(path.join(rootDir, 'src', 'App.jsx'), 'utf8');
    const idxPwa = appCode.indexOf('<PWAInstallPrompt />');
    const idxCloseEb = appCode.lastIndexOf('</ErrorBoundary>');
    assert.ok(idxPwa > 0 && idxPwa < idxCloseEb, '<PWAInstallPrompt /> debe estar protegido dentro de <ErrorBoundary>');
  });

  test('TAL-203: El build de producción (dist/) cubre todo el App Shell en el precaché sin duplicados ni enlaces manifest repetidos', () => {
    const distIndexPath = path.join(rootDir, 'dist', 'index.html');
    const distSwPath = path.join(rootDir, 'dist', 'sw.js');
    if (!fs.existsSync(distIndexPath) || !fs.existsSync(distSwPath)) {
      return;
    }

    const htmlCompilado = fs.readFileSync(distIndexPath, 'utf8');
    const swCompilado = fs.readFileSync(distSwPath, 'utf8');

    const cantidadLinksManifest = [...htmlCompilado.matchAll(/rel="manifest"/g)].length;
    assert.equal(
      cantidadLinksManifest,
      1,
      'dist/index.html debe contener exactamente un <link rel="manifest">',
    );

    const recursosIniciales = [
      ...htmlCompilado.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
    ].map((coincidencia) => coincidencia[1].replace(/^\//, ''));

    assert.ok(
      recursosIniciales.length >= 2,
      'dist/index.html debe referenciar sus módulos JS y CSS del App Shell',
    );
    for (const recurso of recursosIniciales) {
      assert.ok(
        swCompilado.includes(recurso),
        `El recurso crítico del App Shell "${recurso}" debe formar parte del precaché en dist/sw.js`,
      );
    }

    const urlsManifiesto = [...swCompilado.matchAll(/"url":"([^"]+)"/g)].map(
      (coincidencia) => coincidencia[1],
    );
    assert.equal(
      urlsManifiesto.length,
      new Set(urlsManifiesto).size,
      'El manifiesto inyectado en dist/sw.js no debe contener entradas duplicadas',
    );
    assert.ok(urlsManifiesto.includes('manifest.json'), 'manifest.json debe estar precacheado');
    assert.ok(urlsManifiesto.includes('pwa-192x192.png'), 'Los íconos PWA deben estar precacheados');
  });
});

