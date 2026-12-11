import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const URL = 'http://localhost:4174';

// Extrae evaluateSafeMathExpression desde Vendor/app.js para validar CP-07 a CP-09
function loadMathEvaluator() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const appPath = path.resolve(__dirname, '../../Vendor/app.js');
  const code = fs.readFileSync(appPath, 'utf8');
  const match = code.match(/function evaluateSafeMathExpression\(expr\)[\s\S]*?\n\}/);
  if (!match) throw new Error('No se encontró evaluateSafeMathExpression en Vendor/app.js');
  const ctx = {};
  vm.runInNewContext(`${match[0]}; this.evalMath = evaluateSafeMathExpression;`, ctx);
  return ctx.evalMath;
}

const evalMath = loadMathEvaluator();

function todayISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function seedStorage(page, payload) {
  await page.addInitScript((data) => {
    for (const [k, v] of Object.entries(data)) {
      localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
  }, payload);
}

test.beforeEach(async ({ page }) => {
  await page.goto(URL);
  await page.waitForSelector('text=Ingresos', { timeout: 10000 });
});

test('CP-01: Registrar un gasto con todos sus datos', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('25000');
  await page.getByPlaceholder('Descripción del gasto').fill('Mercado');

  const modal = page.locator('.hx-modal');
  await modal.getByRole('button', { name: /Uso/i }).click();
  await page.getByText('Comida', { exact: true }).click();

  await modal.getByRole('button', { name: /Cuenta/i }).click();
  await page.getByText('Efectivo', { exact: true }).click();

  await modal.getByRole('button', { name: /Resp\./i }).click();
  await page.getByText('Madre', { exact: true }).click();

  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();
  await expect(page.getByText('Gasto registrado correctamente')).toBeVisible();
  await expect(page.getByText('Mercado')).toBeVisible();
  await expect(page.getByText('-$25,000').first()).toBeVisible();
});

test('CP-02: Intentar guardar un gasto sin monto', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('Descripción del gasto').fill('Prueba');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  const isMissing = await page.getByPlaceholder('0.00').evaluate((el) => el.validity.valueMissing);
  expect(isMissing).toBe(true);
  await expect(page.getByRole('button', { name: /REGISTRAR GASTO/i })).toBeVisible();
});

test('CP-03: Editar un gasto existente', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('25000');
  await page.getByPlaceholder('Descripción del gasto').fill('Mercado');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await page.getByRole('button', { name: 'Editar gasto' }).first().click();
  await page.getByPlaceholder('0.00').fill('30000');
  await page.getByRole('button', { name: /ACTUALIZAR GASTO/i }).click();

  await expect(page.getByText('Gasto actualizado correctamente')).toBeVisible();
  await expect(page.getByText('-$30,000').first()).toBeVisible();
});

test('CP-04: Eliminar un gasto', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('30000');
  await page.getByPlaceholder('Descripción del gasto').fill('Mercado');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await page.getByRole('button', { name: 'Eliminar gasto' }).first().click();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(page.getByText('Gasto eliminado')).toBeVisible();
});

test('CP-05: Separadores de miles al escribir el monto', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  const amountInput = page.getByPlaceholder('0.00');
  await amountInput.fill('1500000');
  await expect(amountInput).toHaveValue('1,500,000');

  await page.getByPlaceholder('Descripción del gasto').fill('Compra grande');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();
  await expect(page.getByText('-$1,500,000').first()).toBeVisible();
});

test('CP-06: Calculadora - Operación con prioridad de operadores', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.locator('form button[type="button"]').first().click();

  for (const k of ['1', '2', '5', '0', '0', '*', '3', '+', '2', '0', '0', '0', '=']) {
    await page.getByRole('button', { name: k, exact: true }).click();
  }
  await page.getByRole('button', { name: /USAR/i }).click();
  await expect(page.getByPlaceholder('0.00')).toHaveValue('39,500');
});

test('CP-07: Calculadora - Operación con paréntesis', async () => {
  expect(evalMath('(10000 + 5000) * 2')).toBe(30000);
});

test('CP-08: Calculadora - División por cero', async ({ page }) => {
  expect(() => evalMath('5000 / 0')).toThrow('División por cero');

  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.locator('form button[type="button"]').first().click();
  for (const k of ['5', '0', '0', '0', '/', '0', '=']) {
    await page.getByRole('button', { name: k, exact: true }).click();
  }
  await expect(page.getByText('Error')).toBeVisible();
  await page.getByRole('button', { name: /USAR/i }).click();
  await expect(page.getByPlaceholder('0.00')).toHaveValue('');
});

test('CP-09: Calculadora - Expresión incompleta o paréntesis sin cerrar', async ({ page }) => {
  expect(() => evalMath('5000 +')).toThrow(/Número inválido|Expresión incompleta/);
  expect(() => evalMath('(2000 * 3')).toThrow('Paréntesis sin cerrar');

  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.locator('form button[type="button"]').first().click();
  for (const k of ['5', '0', '0', '0', '+', '=']) {
    await page.getByRole('button', { name: k, exact: true }).click();
  }
  await expect(page.getByText('Error')).toBeVisible();
});

test('CP-10: Registrar un ingreso', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Ingreso/i }).click();
  await page.getByPlaceholder('0.00').fill('2000000');
  await page.getByPlaceholder(/Descripción del ingreso/i).fill('Salario mensual');

  const modal = page.locator('.hx-modal');
  await modal.getByRole('button', { name: /Cuenta/i }).click();
  await page.getByText('Débito', { exact: true }).click();

  await page.getByRole('button', { name: /REGISTRAR INGRESO/i }).click();
  await expect(page.getByText('Ingreso sumado a Débito')).toBeVisible();
  await expect(page.getByText('+$2,000,000').first()).toBeVisible();
});

test('CP-11: Crear una fuente de ingreso que ya existe', async ({ page }) => {
  await page.getByRole('button', { name: 'Capital', exact: true }).click();
  await page.getByRole('button', { name: /Nueva Fuente/i }).click();
  await page.getByPlaceholder(/Ej\. Salario/i).fill('Salario');
  await page.getByRole('button', { name: /GUARDAR FUENTE/i }).click();

  await expect(page.getByText('Esa fuente de ingreso ya existe')).toBeVisible();
});

test('CP-12: Crear una cuenta con saldo inicial', async ({ page }) => {
  await page.getByRole('button', { name: 'Capital', exact: true }).click();
  await page.getByRole('button', { name: /Nueva Cuenta/i }).click();
  await page.getByPlaceholder(/Ej\. Nequi/i).fill('Ahorros Meta');
  await page.getByPlaceholder('0.00').fill('500000');
  await page.getByRole('button', { name: /CREAR CUENTA/i }).click();

  await expect(page.getByText('Cuenta "Ahorros Meta" creada')).toBeVisible();
  await expect(page.getByText('$500,000').first()).toBeVisible();
});

test('CP-13: Crear una cuenta con un nombre repetido', async ({ page }) => {
  await page.getByRole('button', { name: 'Capital', exact: true }).click();
  await page.getByRole('button', { name: /Nueva Cuenta/i }).click();
  await page.getByPlaceholder(/Ej\. Nequi/i).fill('Ahorros');
  await page.getByRole('button', { name: /CREAR CUENTA/i }).click();

  await expect(page.getByText('Ya existe una cuenta con ese nombre')).toBeVisible();
});

test('CP-14: Filtrar por categoría y rango de fechas en Historial', async ({ page }) => {
  const today = todayISO(0);
  const categories = ['Comida', 'Transporte', 'Servicios'];
  const items = Array.from({ length: 30 }, (_, i) => ({
    id: `exp-${i}`,
    amount: 10000,
    description: `Gasto ${i}`,
    date: today,
    category: categories[i % 3],
    method: 'Efectivo',
    responsible: 'Yo',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }));

  await seedStorage(page, { hestia_expenses: items });
  await page.reload();
  await page.getByRole('button', { name: 'Historial', exact: true }).click();
  await expect(page.getByText('Listado (30)')).toBeVisible();

  await page.getByRole('button', { name: /Filtros \(Gastos\)/i }).click();
  await page.locator('div:has(> label:text-is("Fecha Desde")) input').fill(today);
  await page.locator('div:has(> label:text-is("Fecha Hasta")) input').fill(today);
  await page.locator('select').filter({ hasText: 'Todos los Usos' }).selectOption('Comida');

  await expect(page.getByText('Listado (10)')).toBeVisible();
  await page.getByRole('button', { name: 'Limpiar filtros' }).click();
  await expect(page.getByText('Listado (30)')).toBeVisible();
});

test('CP-15: Ordenar por últimos agregados y últimos editados', async ({ page }) => {
  const today = todayISO(0);
  const items = [
    {
      id: 'exp-1',
      amount: 10000,
      description: 'Primero agregado',
      date: today,
      category: 'Comida',
      method: 'Efectivo',
      responsible: 'Yo',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z'
    },
    {
      id: 'exp-2',
      amount: 20000,
      description: 'Ultimo agregado',
      date: today,
      category: 'Comida',
      method: 'Efectivo',
      responsible: 'Yo',
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:00.000Z'
    }
  ];

  await seedStorage(page, { hestia_expenses: items });
  await page.reload();

  await page.getByLabel('Filtrar gastos').selectOption('added');
  await expect(page.locator('.hx-row-title').first()).toHaveText('Ultimo agregado');

  await page.getByLabel('Filtrar gastos').selectOption('edited');
  await expect(page.locator('.hx-row-title').first()).toHaveText('Primero agregado');
});

test('CP-16: Gráfico de anillo por categoría', async ({ page }) => {
  const today = todayISO(0);
  await seedStorage(page, {
    hestia_expenses: [
      { id: 'c1', amount: 60000, description: 'Almuerzo', date: today, category: 'Comida', method: 'Efectivo', responsible: 'Yo' },
      { id: 'c2', amount: 40000, description: 'Taxi', date: today, category: 'Transporte', method: 'Efectivo', responsible: 'Yo' }
    ]
  });
  await page.reload();
  await page.getByRole('button', { name: 'Historial', exact: true }).click();

  await expect(page.getByText('60.0%')).toBeVisible();
  await expect(page.getByText('40.0%')).toBeVisible();
  await expect(page.getByText('$60,000', { exact: true })).toBeVisible();
  await expect(page.getByText('$40,000', { exact: true })).toBeVisible();
});

test('CP-17: Gráficos - Período sin datos', async ({ page }) => {
  await page.getByRole('button', { name: 'Historial', exact: true }).click();
  await page.getByRole('button', { name: /Filtros \(Gastos\)/i }).click();
  await page.locator('div:has(> label:text-is("Fecha Desde")) input').fill('2099-01-01');
  await page.locator('div:has(> label:text-is("Fecha Hasta")) input').fill('2099-01-31');

  await expect(page.getByText('Sin datos para visualizar en este período').first()).toBeVisible();
});

test('CP-18: Meta de gasto mensual sin superar', async ({ page }) => {
  await page.getByRole('button', { name: /Configurar Meta/i }).click();
  await page.getByPlaceholder('0.00').fill('1000000');
  await page.getByRole('button', { name: /GUARDAR META/i }).click();

  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('750000');
  await page.getByPlaceholder('Descripción del gasto').fill('Arriendo');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await expect(page.getByText('75%', { exact: true })).toBeVisible();
  await expect(page.getByText('Disponible para gastar: $250,000')).toBeVisible();
});

test('CP-19: Meta de gasto mensual superada', async ({ page }) => {
  await seedStorage(page, {
    hestia_spending_goal: { amount: 1000000, period: 'mes', hours: 24, startDate: '', endDate: '' }
  });
  await page.reload();

  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('1200000');
  await page.getByPlaceholder('Descripción del gasto').fill('Gasto alto');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await expect(page.getByText('Excedido por $200,000')).toBeVisible();
});

test('CP-20: Persistencia local - Cerrar y volver a abrir la app', async ({ page, context }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('25000');
  await page.getByPlaceholder('Descripción del gasto').fill('Persistente cierre');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  const storage = await page.evaluate(() => JSON.stringify(localStorage));
  const page2 = await context.newPage();
  await page2.addInitScript((raw) => {
    const data = JSON.parse(raw);
    for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
  }, storage);
  await page2.goto(URL);
  await expect(page2.getByText('Persistente cierre')).toBeVisible();
});

test('CP-21: Persistencia local - Recargar la página en el navegador', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('18000');
  await page.getByPlaceholder('Descripción del gasto').fill('Persistente recarga');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await page.reload();
  await expect(page.getByText('Persistente recarga')).toBeVisible();
});

test('CP-22: Sin conexión - Registrar un gasto en modo sin red (simulación offline)', async ({ page, context }) => {
  await context.setOffline(true);
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('8000');
  await page.getByPlaceholder('Descripción del gasto').fill('Bus');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await expect(page.getByText('Gasto registrado correctamente')).toBeVisible();
  await expect(page.getByText('Bus')).toBeVisible();
});

test('CP-23: Sin conexión - Abrir versión web sin conexión tras primera visita', async ({ page, context }) => {
  await context.setOffline(true);
  const res = await page.reload().catch(() => null);
  expect(res).toBeNull();
});

test('CP-24: Privacidad - Verificar que no se envían datos a servidores', async ({ page }) => {
  const externalRequests = [];
  page.on('request', (req) => {
    if (!req.url().startsWith(URL) && !req.url().startsWith('data:')) {
      externalRequests.push(req.url());
    }
  });
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('12000');
  await page.getByPlaceholder('Descripción del gasto').fill('Privado');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();
  expect(externalRequests).toHaveLength(0);
});

test('CP-25: Respaldo - Exportar el perfil en JSON', async ({ page }) => {
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Exportar Perfil/i }).click()
  ]);
  const content = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(content.app).toBe('Hestia');
  expect(Array.isArray(content.data.methods)).toBe(true);
});

test('CP-26: Respaldo - Restaurar el perfil desde el respaldo', async ({ page }) => {
  await page.getByRole('button', { name: /Agregar Gasto/i }).click();
  await page.getByPlaceholder('0.00').fill('45000');
  await page.getByPlaceholder('Descripción del gasto').fill('Dato Backup');
  await page.getByRole('button', { name: /REGISTRAR GASTO/i }).click();

  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Exportar Perfil/i }).click()
  ]);
  const backupPath = await download.path();

  await page.getByRole('button', { name: /Importar Perfil/i }).click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Seleccionar archivo/i }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(backupPath);

  await page.getByRole('button', { name: /Sobrescribir y Restaurar/i }).click();
  await expect(page.getByText('Perfil restaurado con éxito')).toBeVisible();
});

test('CP-27: Respaldo - Restaurar un archivo inválido', async ({ page }) => {
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  await page.getByRole('button', { name: /Importar Perfil/i }).click();

  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Seleccionar archivo/i }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: 'notas.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('archivo sin formato json')
  });

  await expect(page.getByRole('alert')).toContainText(/not valid JSON|JSON|inválido|corrupto/i);
});

test('CP-28: Configuración - Borrar el perfil', async ({ page }) => {
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  await page.getByRole('button', { name: 'Borrar Perfil', exact: true }).click();
  await page.getByPlaceholder('borrar perfil').fill('borrar perfil');
  await page.getByRole('button', { name: 'Eliminar Todo', exact: true }).click();

  await expect(page.getByText('Perfil borrado y restablecido de fábrica')).toBeVisible();
});

test('CP-29: Configuración - Cambiar tema y tamaño de la interfaz', async ({ page }) => {
  await page.getByRole('button', { name: 'Configuración', exact: true }).click();
  await page.locator('div:has(> div:has-text("Modo Oscuro")) > button').click();
  await page.getByTitle('Aumentar tamaño').click();

  await page.reload();
  const darkSaved = await page.evaluate(() => localStorage.getItem('hestia_dark_mode'));
  const scaleSaved = await page.evaluate(() => localStorage.getItem('hestia_scale'));
  expect(darkSaved).toBe('false');
  expect(scaleSaved).toBe('17');
});

test('CP-30: Accesibilidad - Verificar restricción de zoom en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const content = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(content || '').toMatch(/user-scalable=no|maximum-scale=1/i);
});