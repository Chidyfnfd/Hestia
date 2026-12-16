const {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef
} = React;

// ============================================================================
// CONSTANTES Y CONFIGURACIÓN INICIAL
// ============================================================================
const APP_VERSION = '2.6.0';
const DEVELOPERS = 'Juan Diego Quintero Zambrano';

const DEFAULT_CATEGORIES = ['Servicios', 'Transporte', 'Comida', 'Hogar'];
const DEFAULT_METHODS = ['Crédito', 'Efectivo', 'Ahorros', 'Débito', 'Transferencia'];
const DEFAULT_RESPONSIBLES = ['Yo', 'Madre', 'Padre', 'Hijo', 'Abuelo'];

const DEFAULT_SPENDING_GOAL = {
  amount: 0,
  period: 'mes',
  hours: 24,
  startDate: '',
  endDate: ''
};

// Fuentes de ingreso predeterminadas vinculadas a cuentas iniciales
function buildDefaultIncomeSources(availableMethods) {
  const list = Array.isArray(availableMethods) && availableMethods.length > 0
    ? availableMethods
    : DEFAULT_METHODS;
  const primaryAccount = list.includes('Transferencia') ? 'Transferencia' : list[0];
  const secondaryAccount = list.includes('Efectivo') ? 'Efectivo' : list[0];

  return [
    { id: 'src-salario', name: 'Salario', defaultAccount: primaryAccount },
    { id: 'src-pago', name: 'Pago', defaultAccount: secondaryAccount }
  ];
}

// ============================================================================
// UTILIDADES DE FECHA, FORMATO NUMÉRICO, MIGRACIÓN Y ALMACENAMIENTO LOCAL
// ============================================================================

// Parsea una fecha 'YYYY-MM-DD' en hora local evitando desfases UTC
function parseLocalDate(dateStr) {
  if (!dateStr) return new Date();
  if (typeof dateStr === 'string' && dateStr.indexOf('T') !== -1) {
    return new Date(dateStr);
  }
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  }
  return new Date(dateStr);
}

// Obtiene la fecha actual local en formato YYYY-MM-DD
function getTodayLocalISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Limpia un texto ingresado dejando solo dígitos y un punto decimal
function sanitizeAmountInput(raw) {
  const noCommas = String(raw || '').replace(/,/g, '');
  let result = '';
  let hasDot = false;
  for (let i = 0; i < noCommas.length; i++) {
    const ch = noCommas[i];
    if (ch >= '0' && ch <= '9') {
      result += ch;
    } else if (ch === '.' && !hasDot) {
      hasDot = true;
      result += ch;
    }
  }
  return result;
}

// Formatea un número limpio con separadores visuales de miles, millones, etc.
function formatAmountWithSeparators(cleanStr) {
  if (cleanStr === '' || cleanStr === null || cleanStr === undefined) return '';
  const parts = String(cleanStr).split('.');
  const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (parts.length > 1) {
    return `${intPart}.${parts[1]}`;
  }
  return intPart;
}

// Migra suavemente registros antiguos asegurando createdAt y updatedAt
function migrateTransactionRecord(item, fallbackType) {
  const safeItem = item && typeof item === 'object' ? item : {};
  const fallbackCreated = safeItem.createdAt
    ? safeItem.createdAt
    : safeItem.timestamp
    ? new Date(safeItem.timestamp).toISOString()
    : safeItem.date
    ? parseLocalDate(safeItem.date).toISOString()
    : new Date().toISOString();

  const fallbackUpdated = safeItem.updatedAt
    ? safeItem.updatedAt
    : safeItem.lastModified
    ? new Date(safeItem.lastModified).toISOString()
    : fallbackCreated;

  const base = Object.assign({}, safeItem, {
    id: safeItem.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    amount: Number(safeItem.amount) || 0,
    description: safeItem.description || 'Sin descripción',
    date: safeItem.date || getTodayLocalISO(),
    method: safeItem.method || 'Efectivo',
    responsible: safeItem.responsible || 'Yo',
    createdAt: fallbackCreated,
    updatedAt: fallbackUpdated,
    timestamp: safeItem.timestamp || new Date(fallbackCreated).getTime(),
    lastModified: safeItem.lastModified || new Date(fallbackUpdated).getTime()
  });

  if (fallbackType === 'income') {
    base.source = safeItem.source || safeItem.category || 'Salario';
    return base;
  }

  base.category = safeItem.category || 'General';
  return base;
}

// Migra fuentes de ingreso desde formato antiguo o estructura incompleta
function migrateIncomeSources(rawSources, availableMethods) {
  const list = Array.isArray(availableMethods) && availableMethods.length > 0
    ? availableMethods
    : DEFAULT_METHODS;
  if (!Array.isArray(rawSources) || rawSources.length === 0) {
    return buildDefaultIncomeSources(list);
  }
  const fallbackAcc = list[0] || 'Efectivo';
  return rawSources.map((src, idx) => {
    if (typeof src === 'string') {
      return {
        id: `src-migrated-${idx}-${src.toLowerCase().replace(/\s+/g, '-')}`,
        name: src,
        defaultAccount: fallbackAcc
      };
    }
    return {
      id: (src && src.id) || `src-${idx}-${Date.now()}`,
      name: (src && src.name) || 'Ingreso',
      defaultAccount: src && list.includes(src.defaultAccount) ? src.defaultAccount : fallbackAcc
    };
  });
}

// Hook personalizado para persistencia reactiva en localStorage con migración opcional
function useLocalDB(key, initialValue, migrateFn) {
  const [data, setData] = useState(() => {
    try {
      const item = window.localStorage.getItem(key);
      if (item === null) {
        const resolvedInit = typeof initialValue === 'function' ? initialValue() : initialValue;
        return migrateFn ? migrateFn(resolvedInit) : resolvedInit;
      }
      const parsed = JSON.parse(item);
      return migrateFn ? migrateFn(parsed) : parsed;
    } catch (error) {
      const resolvedInit = typeof initialValue === 'function' ? initialValue() : initialValue;
      return migrateFn ? migrateFn(resolvedInit) : resolvedInit;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(data));
    } catch (error) {
      console.error('Error guardando en localStorage:', key, error);
    }
  }, [key, data]);

  return [data, setData];
}

// ============================================================================
// DETECCIÓN DE ENTORNO NATIVO (CAPACITOR / ANDROID WEBVIEW) Y EXPORTACIÓN
// ============================================================================
function isCapacitorNativeEnvironment() {
  if (typeof window === 'undefined') return false;
  const cap = window.Capacitor;
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') {
    return Boolean(cap.isNativePlatform());
  }
  return Boolean(cap.platform && cap.platform !== 'web');
}

function isUserCancellationError(err) {
  if (!err) return false;
  const msg = String(err.message || err).toLowerCase();
  return (
    msg.includes('cancel') ||
    msg.includes('canceled') ||
    msg.includes('cancelled') ||
    msg.includes('dismiss') ||
    msg.includes('abort')
  );
}

// Renderiza modales directamente en document.body para que la sombra y el desenfoque cubran toda la pantalla
function renderModalPortal(node) {
  if (
    typeof ReactDOM !== 'undefined' &&
    typeof ReactDOM.createPortal === 'function' &&
    typeof document !== 'undefined' &&
    document.body
  ) {
    return ReactDOM.createPortal(node, document.body);
  }
  return node;
}

// ============================================================================
// SISTEMA DE ICONOS SVG AUTOCONTENIDOS (100% OFFLINE SIN DEPENDENCIAS EXTERNAS)
// ============================================================================
function SvgIcon(props) {
  const size = props.size || 20;
  const className = props.className || '';
  const style = props.style || {};
  return React.createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: '2',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className: `shrink-0 ${className}`,
      style: style
    },
    props.children
  );
}

const Home = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'm3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }),
    React.createElement('polyline', { points: '9 22 9 12 15 12 15 22' })
  );

const PieChart = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M21.21 15.89A10 10 0 1 1 8 2.83' }),
    React.createElement('path', { d: 'M22 12A10 10 0 0 0 12 2v10z' })
  );

const Wallet = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', {
      d: 'M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1'
    }),
    React.createElement('path', { d: 'M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4' })
  );

const Settings = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('circle', { cx: '12', cy: '12', r: '3' }),
    React.createElement('path', {
      d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z'
    })
  );

const Info = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('circle', { cx: '12', cy: '12', r: '10' }),
    React.createElement('line', { x1: '12', y1: '16', x2: '12', y2: '12' }),
    React.createElement('line', { x1: '12', y1: '8', x2: '12.01', y2: '8' })
  );

const Plus = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('line', { x1: '12', y1: '5', x2: '12', y2: '19' }),
    React.createElement('line', { x1: '5', y1: '12', x2: '19', y2: '12' })
  );

const Calculator = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('rect', { x: '4', y: '2', width: '16', height: '20', rx: '2' }),
    React.createElement('line', { x1: '8', y1: '6', x2: '16', y2: '6' }),
    React.createElement('line', { x1: '16', y1: '14', x2: '16', y2: '18' }),
    React.createElement('path', { d: 'M16 10h.01' }),
    React.createElement('path', { d: 'M12 10h.01' }),
    React.createElement('path', { d: 'M8 10h.01' }),
    React.createElement('path', { d: 'M12 14h.01' }),
    React.createElement('path', { d: 'M8 14h.01' }),
    React.createElement('path', { d: 'M12 18h.01' }),
    React.createElement('path', { d: 'M8 18h.01' })
  );

const Moon = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' })
  );

const Sun = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('circle', { cx: '12', cy: '12', r: '4' }),
    React.createElement('path', { d: 'M12 2v2' }),
    React.createElement('path', { d: 'M12 20v2' }),
    React.createElement('path', { d: 'm4.93 4.93 1.41 1.41' }),
    React.createElement('path', { d: 'm17.66 17.66 1.41 1.41' }),
    React.createElement('path', { d: 'M2 12h2' }),
    React.createElement('path', { d: 'M20 12h2' }),
    React.createElement('path', { d: 'm6.34 17.66-1.41 1.41' }),
    React.createElement('path', { d: 'm19.07 4.93-1.41 1.41' })
  );

const Edit2 = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' })
  );

const Trash2 = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polyline', { points: '3 6 5 6 21 6' }),
    React.createElement('path', {
      d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'
    }),
    React.createElement('line', { x1: '10', y1: '11', x2: '10', y2: '17' }),
    React.createElement('line', { x1: '14', y1: '11', x2: '14', y2: '17' })
  );

const X = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('line', { x1: '18', y1: '6', x2: '6', y2: '18' }),
    React.createElement('line', { x1: '6', y1: '6', x2: '18', y2: '18' })
  );

const Check = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polyline', { points: '20 6 9 17 4 12' })
  );

const Filter = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polygon', { points: '22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3' })
  );

const BarChart2 = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('line', { x1: '18', y1: '20', x2: '18', y2: '10' }),
    React.createElement('line', { x1: '12', y1: '20', x2: '12', y2: '4' }),
    React.createElement('line', { x1: '6', y1: '20', x2: '6', y2: '14' })
  );

const TrendingUp = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polyline', { points: '23 6 13.5 15.5 8.5 10.5 1 18' }),
    React.createElement('polyline', { points: '17 6 23 6 23 12' })
  );

const ArrowDownLeft = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('line', { x1: '17', y1: '7', x2: '7', y2: '17' }),
    React.createElement('polyline', { points: '17 17 7 17 7 7' })
  );

const ArrowUpRight = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('line', { x1: '7', y1: '17', x2: '17', y2: '7' }),
    React.createElement('polyline', { points: '7 7 17 7 17 17' })
  );

const ChevronDown = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polyline', { points: '6 9 12 15 18 9' })
  );

const Tag = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', {
      d: 'M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z'
    }),
    React.createElement('path', { d: 'M7 7h.01' })
  );

const CreditCard = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('rect', { x: '1', y: '4', width: '22', height: '16', rx: '2', ry: '2' }),
    React.createElement('line', { x1: '1', y1: '10', x2: '23', y2: '10' })
  );

const User = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' }),
    React.createElement('circle', { cx: '12', cy: '7', r: '4' })
  );

const Calendar = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('rect', { x: '3', y: '4', width: '18', height: '18', rx: '2', ry: '2' }),
    React.createElement('line', { x1: '16', y1: '2', x2: '16', y2: '6' }),
    React.createElement('line', { x1: '8', y1: '2', x2: '8', y2: '6' }),
    React.createElement('line', { x1: '3', y1: '10', x2: '21', y2: '10' })
  );

const DollarSign = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('line', { x1: '12', y1: '1', x2: '12', y2: '23' }),
    React.createElement('path', { d: 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6' })
  );

const Maximize2 = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polyline', { points: '15 3 21 3 21 9' }),
    React.createElement('polyline', { points: '9 21 3 21 3 15' }),
    React.createElement('line', { x1: '21', y1: '3', x2: '14', y2: '10' }),
    React.createElement('line', { x1: '3', y1: '21', x2: '10', y2: '14' })
  );

const Minimize2 = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polyline', { points: '4 14 10 14 10 20' }),
    React.createElement('polyline', { points: '20 10 14 10 14 4' }),
    React.createElement('line', { x1: '14', y1: '10', x2: '21', y2: '3' }),
    React.createElement('line', { x1: '3', y1: '21', x2: '10', y2: '14' })
  );

const Download = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }),
    React.createElement('polyline', { points: '7 10 12 15 17 10' }),
    React.createElement('line', { x1: '12', y1: '15', x2: '12', y2: '3' })
  );

const Upload = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }),
    React.createElement('polyline', { points: '17 8 12 3 7 8' }),
    React.createElement('line', { x1: '12', y1: '3', x2: '12', y2: '15' })
  );

const Layers = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('polygon', { points: '12 2 2 7 12 12 22 7 12 2' }),
    React.createElement('polyline', { points: '2 17 12 22 22 17' }),
    React.createElement('polyline', { points: '2 12 12 17 22 12' })
  );

const AlertTriangle = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', {
      d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z'
    }),
    React.createElement('line', { x1: '12', y1: '9', x2: '12', y2: '13' }),
    React.createElement('line', { x1: '12', y1: '17', x2: '12.01', y2: '17' })
  );

const CopyIcon = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('rect', { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' }),
    React.createElement('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' })
  );

const ClipboardPaste = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M15 2H9a1 1 0 0 0-1 1v2c0 .6.4 1 1 1h6c.6 0 1-.4 1-1V3c0-.6-.4-1-1-1Z' }),
    React.createElement('path', {
      d: 'M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2M11 14h10'
    }),
    React.createElement('path', { d: 'm17 10 4 4-4 4' })
  );

const MoreVertical = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('circle', { cx: '12', cy: '5', r: '1.5', fill: 'currentColor' }),
    React.createElement('circle', { cx: '12', cy: '12', r: '1.5', fill: 'currentColor' }),
    React.createElement('circle', { cx: '12', cy: '19', r: '1.5', fill: 'currentColor' })
  );

const Target = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('circle', { cx: '12', cy: '12', r: '10' }),
    React.createElement('circle', { cx: '12', cy: '12', r: '6' }),
    React.createElement('circle', { cx: '12', cy: '12', r: '2' })
  );

// Marcas de agua de las tarjetas de capital: billete, y flecha + monedas (ingresado / gastado)
const Banknote = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('rect', { x: '2', y: '6', width: '20', height: '12', rx: '2' }),
    React.createElement('circle', { cx: '12', cy: '12', r: '2.5' }),
    React.createElement('path', { d: 'M6 12h.01M18 12h.01' })
  );

// Monedas apiladas (base común de CoinsUp y CoinsDown)
const coinStack = [
  React.createElement('ellipse', { key: 'c1', cx: '16', cy: '14', rx: '5', ry: '2' }),
  React.createElement('path', { key: 'c2', d: 'M11 14v5c0 1.1 2.24 2 5 2s5-.9 5-2v-5' }),
  React.createElement('path', { key: 'c3', d: 'M11 16.5c0 1.1 2.24 2 5 2s5-.9 5-2' })
];

const CoinsUp = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M6 11V3' }),
    React.createElement('path', { d: 'm2.5 6.5 3.5-3.5 3.5 3.5' }),
    coinStack
  );

const CoinsDown = (p) =>
  React.createElement(
    SvgIcon,
    p,
    React.createElement('path', { d: 'M6 3v8' }),
    React.createElement('path', { d: 'm2.5 7.5 3.5 3.5 3.5-3.5' }),
    coinStack
  );

// Estilos complementarios para asegurar compatibilidad total con vendor/tailwind.css estático
const OFFLINE_EXTRA_CSS = `
  .hidden { display: none !important; }
  .sticky { position: sticky; }
  .inset-0 { top: 0 !important; right: 0 !important; bottom: 0 !important; left: 0 !important; }
  .inset-x-0 { left: 0; right: 0; }
  .inset-y-0 { top: 0; bottom: 0; }
  .top-1\\/2 { top: 50%; }
  .-translate-y-1\\/2 { transform: translateY(-50%); }
  .right-2 { right: 0.5rem; }
  .right-2\\.5 { right: 0.625rem; }
  .mx-auto { margin-left: auto; margin-right: auto; }
  .ml-auto { margin-left: auto; }
  .self-start { align-self: flex-start; }
  .flex-wrap { flex-wrap: wrap; }
  .items-start { align-items: flex-start; }
  .grid-cols-1 { grid-template-columns: repeat(1, minmax(0, 1fr)); }
  .grid-cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .col-span-2 { grid-column: span 2 / span 2; }
  .col-span-4 { grid-column: span 4 / span 4; }
  .row-span-2 { grid-row: span 2 / span 2; }
  .max-w-2xl { max-width: 42rem; }
  .max-w-7xl { max-width: 80rem; }
  .max-h-\\[85vh\\] { max-height: 85vh; }
  .max-h-\\[90vh\\] { max-height: 90vh; }
  .pb-24 { padding-bottom: 6rem; }
  .border-r { border-right-width: 1px; border-right-style: solid; }
  .leading-tight { line-height: 1.25; }
  .leading-relaxed { line-height: 1.625; }
  .underline { text-decoration: underline; }
  .scrollbar-hide::-webkit-scrollbar { display: none; }
  .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
  .shrink-0 { flex-shrink: 0; }
  .select-none { user-select: none; }
  .select-all { user-select: all; }
  .appearance-none { -webkit-appearance: none; appearance: none; }
  .backdrop-blur-sm { -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
  .gap-1\\.5 { gap: 0.375rem; }
  .gap-2\\.5 { gap: 0.625rem; }
  .gap-3\\.5 { gap: 0.875rem; }
  .gap-4 { gap: 1rem; }
  .gap-5 { gap: 1.25rem; }
  .gap-6 { gap: 1.5rem; }
  .space-y-3 > :not([hidden]) ~ :not([hidden]) { margin-top: 0.75rem; }
  .space-y-3\\.5 > :not([hidden]) ~ :not([hidden]) { margin-top: 0.875rem; }
  .space-y-4 > :not([hidden]) ~ :not([hidden]) { margin-top: 1rem; }
  .space-y-5 > :not([hidden]) ~ :not([hidden]) { margin-top: 1.25rem; }
  .space-y-6 > :not([hidden]) ~ :not([hidden]) { margin-top: 1.5rem; }
  .p-3\\.5 { padding: 0.875rem; }
  .py-1\\.5 { padding-top: 0.375rem; padding-bottom: 0.375rem; }
  .py-2\\.5 { padding-top: 0.625rem; padding-bottom: 0.625rem; }
  .py-3\\.5 { padding-top: 0.875rem; padding-bottom: 0.875rem; }
  .px-2\\.5 { padding-left: 0.625rem; padding-right: 0.625rem; }
  .px-3\\.5 { padding-left: 0.875rem; padding-right: 0.875rem; }
  .pt-2\\.5 { padding-top: 0.625rem; }
  .mb-1\\.5 { margin-bottom: 0.375rem; }
  .mt-0\\.5 { margin-top: 0.125rem; }
  .mt-1\\.5 { margin-top: 0.375rem; }
  .w-14 { width: 3.5rem; }
  .h-14 { height: 3.5rem; }
  .w-20 { width: 5rem; }
  .h-20 { height: 5rem; }
  .w-28 { width: 7rem; }
  .h-28 { height: 7rem; }
  .w-36 { width: 9rem; }
  .h-36 { height: 9rem; }
  .w-44 { width: 11rem; }
  .h-44 { height: 11rem; }
  .w-40 { width: 10rem; }
  .h-1\\.5 { height: 0.375rem; }
  .h-2\\.5 { height: 0.625rem; }
  .pl-3 { padding-left: 0.75rem; }
  .pl-8 { padding-left: 2rem; }
  .pl-9 { padding-left: 2.25rem; }
  .pr-5 { padding-right: 1.25rem; }
  .pr-7 { padding-right: 1.75rem; }
  .pr-8 { padding-right: 2rem; }
  .opacity-40 { opacity: 0.4; }
  .cursor-not-allowed { cursor: not-allowed; }
  .min-w-\\[3\\.2rem\\] { min-width: 3.2rem; }
  .max-w-\\[26px\\] { max-width: 26px; }
  .z-\\[60\\] { z-index: 60; }
  .z-\\[65\\] { z-index: 65; }
  .z-\\[70\\] { z-index: 70; }
  .z-\\[75\\] { z-index: 75; }
  .z-\\[80\\] { z-index: 80; }
  .border-red-500\\/30 { border-color: rgba(239, 68, 68, 0.3); }
  .hover\\:bg-\\[\\#E32636\\]:hover { background-color: #E32636; }

  /* Slider personalizado para Tamaño de Interfaz */
  input[type="range"].hestia-slider {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 8px;
    border-radius: 9999px;
    outline: none;
    cursor: pointer;
  }
  input[type="range"].hestia-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 20px;
    height: 20px;
    border-radius: 9999px;
    background: #E32636;
    border: 3px solid #ffffff;
    box-shadow: 0 2px 8px rgba(227, 38, 54, 0.55);
    cursor: pointer;
    transition: transform 0.15s ease;
  }
  input[type="range"].hestia-slider::-webkit-slider-thumb:hover {
    transform: scale(1.15);
  }
  input[type="range"].hestia-slider::-moz-range-thumb {
    width: 20px;
    height: 20px;
    border-radius: 9999px;
    background: #E32636;
    border: 3px solid #ffffff;
    box-shadow: 0 2px 8px rgba(227, 38, 54, 0.55);
    cursor: pointer;
    transition: transform 0.15s ease;
  }

  /* Colores verdes y acentos */
  .bg-green-600 { background-color: #16a34a; }
  .hover\\:bg-green-700:hover { background-color: #15803d; }
  .text-green-400 { color: #4ade80; }
  .text-green-500 { color: #22c55e; }
  .hover\\:text-green-500:hover { color: #22c55e; }
  .focus\\:border-green-500:focus { border-color: #22c55e; }
  .hover\\:border-green-500:hover { border-color: #22c55e; }
  .bg-green-500\\/10 { background-color: rgba(34, 197, 94, 0.12); }
  .hover\\:bg-green-500\\/15:hover { background-color: rgba(34, 197, 94, 0.16); }
  .hover\\:border-green-500\\/40:hover { border-color: rgba(34, 197, 94, 0.4); }

  .bg-red-500\\/10 { background-color: rgba(239, 68, 68, 0.12); }
  .bg-red-500\\/15 { background-color: rgba(239, 68, 68, 0.16); }
  .hover\\:bg-red-500\\/10:hover { background-color: rgba(239, 68, 68, 0.12); }
  .bg-blue-500\\/15 { background-color: rgba(59, 130, 246, 0.16); }
  .hover\\:bg-blue-500\\/15:hover { background-color: rgba(59, 130, 246, 0.16); }
  .text-blue-400 { color: #60a5fa; }

  .bg-white\\/15 { background-color: rgba(255, 255, 255, 0.15); }
  .text-white\\/85 { color: rgba(255, 255, 255, 0.85); }
  .bg-black\\/20 { background-color: rgba(0, 0, 0, 0.2); }
  .hover\\:bg-black\\/30:hover { background-color: rgba(0, 0, 0, 0.3); }
  .hover\\:bg-black\\/35:hover { background-color: rgba(0, 0, 0, 0.35); }
  .bg-black\\/70 { background-color: rgba(0, 0, 0, 0.72); }
  .bg-black\\/75 { background-color: rgba(0, 0, 0, 0.75); }
  .bg-black\\/80 { background-color: rgba(0, 0, 0, 0.8); }
  .dark .dark\\:bg-gray-950 { background-color: #030712; }
  .dark .dark\\:bg-gray-900 { background-color: #111827; }
  .dark .dark\\:bg-gray-800 { background-color: #1f2937; }
  .dark .dark\\:hover\\:bg-gray-800:hover { background-color: #1f2937; }
  .dark .dark\\:hover\\:bg-gray-700:hover { background-color: #374151; }
  .dark .dark\\:border-gray-800 { border-color: #1f2937; }
  .dark .dark\\:border-gray-700 { border-color: #374151; }
  .dark .dark\\:hover\\:border-gray-700:hover { border-color: #374151; }
  .dark .dark\\:text-white { color: #ffffff; }
  .dark .dark\\:text-gray-100 { color: #f3f4f6; }
  .dark .dark\\:text-gray-200 { color: #e5e7eb; }
  .dark .dark\\:text-gray-300 { color: #d1d5db; }
  .dark .dark\\:text-gray-400 { color: #9ca3af; }
  .dark .dark\\:text-gray-500 { color: #6b7280; }
  .dark .dark\\:hover\\:text-white:hover { color: #ffffff; }
  .dark .dark\\:hover\\:text-gray-200:hover { color: #e5e7eb; }

  @media (min-width: 640px) {
    .sm\\:flex-row { flex-direction: row; }
    .sm\\:items-center { align-items: center; }
    .sm\\:self-auto { align-self: auto; }
    .sm\\:grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sm\\:grid-cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .sm\\:text-sm { font-size: 0.875rem; line-height: 1.25rem; }
    .sm\\:text-4xl { font-size: 2.25rem; line-height: 2.5rem; }
  }

  @media (min-width: 768px) {
    .md\\:grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .md\\:p-5 { padding: 1.25rem; }
    .md\\:p-6 { padding: 1.5rem; }
    .md\\:p-9 { padding: 2.25rem; }
    .md\\:text-2xl { font-size: 1.5rem; line-height: 2rem; }
    .md\\:text-5xl { font-size: 3rem; line-height: 1; }
  }

  /* Modo Vertical / Móvil / Tablet Portrait por defecto */
  .hestia-sidebar {
    display: none !important;
  }
  .hestia-mobile-header {
    display: flex !important;
    width: 100%;
  }
  .hestia-mobile-nav {
    display: flex !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    width: 100% !important;
  }
  .hestia-main-shell {
    padding-left: 0 !important;
  }

  /* Barra lateral y 2 columnas en orientación horizontal (incluyendo móvil) o pantallas anchas (>= 1024px) */
  @media (orientation: landscape), (min-width: 1024px) {
    .hestia-sidebar {
      display: flex !important;
      width: 16rem;
      flex-direction: column;
      position: fixed;
      top: 0;
      bottom: 0;
      left: 0;
      overflow-y: auto;
    }
    .hestia-mobile-header {
      display: none !important;
    }
    .hestia-mobile-nav {
      display: none !important;
    }
    .hestia-main-shell {
      padding-left: 16rem !important;
    }
    .lg\\:flex { display: flex !important; }
    .lg\\:hidden { display: none !important; }
    .lg\\:w-64 { width: 16rem; }
    .lg\\:flex-col { flex-direction: column; }
    .lg\\:fixed { position: fixed; }
    .lg\\:inset-y-0 { top: 0; bottom: 0; }
    .lg\\:left-0 { left: 0; }
    .lg\\:pl-64 { padding-left: 16rem; }
    .lg\\:pb-10 { padding-bottom: 2.5rem; }
    .lg\\:p-8 { padding: 2rem; }
    .lg\\:grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .lg\\:bottom-6 { bottom: 1.5rem; }
    .lg\\:right-6 { right: 1.5rem; }
  }
`;

// ============================================================================
// CAPA DE DISEÑO "BRASA" (tokens, neutros cálidos, componentes y movimiento)
// ============================================================================
const HESTIA_DESIGN_CSS = `
/* ---------- 1. TOKENS ---------- */
:root, .hestia-root {
  --hx-red: #E32636;
  --hx-red-400: #EA5C68;
  --hx-red-600: #CB1A29;
  --hx-red-700: #A71622;
  --hx-red-text: #E32636;
  --hx-red-tint: rgba(227, 38, 54, 0.08);
  --hx-red-tint-2: rgba(227, 38, 54, 0.14);
  --hx-red-line: rgba(227, 38, 54, 0.30);
  --hx-red-glow: rgba(227, 38, 54, 0.45);

  --hx-green: #16A34A;
  --hx-green-text: #15803D;
  --hx-green-tint: rgba(22, 163, 74, 0.11);

  --hx-bg: #F7F4F3;
  --hx-surface: #FFFFFF;
  --hx-surface-2: #FAF6F5;
  --hx-surface-3: #F3EEEC;
  --hx-surface-4: #E9E2DF;
  --hx-track: #D9D0CC;
  --hx-row-hover: #FFFFFF;
  --hx-border: #E8E1DE;
  --hx-border-soft: #F0EAE8;
  --hx-border-strong: #D6CDC9;
  --hx-text: #1C1917;
  --hx-text-2: #57534E;
  --hx-text-3: #6B645F;
  --hx-text-4: #857D79;

  --hx-shadow-sm: 0 1px 2px rgba(28, 25, 23, 0.04), 0 1px 1px rgba(28, 25, 23, 0.03);
  --hx-shadow-md: 0 1px 2px rgba(28, 25, 23, 0.05), 0 10px 24px -10px rgba(28, 25, 23, 0.14);
  --hx-ease: cubic-bezier(0.22, 0.8, 0.24, 1);
}

.hestia-root {
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif;
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  color: var(--hx-text);
  background-color: var(--hx-bg);
  background-image: radial-gradient(60rem 26rem at 90% -8%, rgba(227, 38, 54, 0.07), transparent 62%);
  background-repeat: no-repeat;
}

:root.dark, .hestia-root.dark {
  --hx-red-text: #EA5C68;
  --hx-red-tint: rgba(227, 38, 54, 0.11);
  --hx-red-tint-2: rgba(227, 38, 54, 0.20);
  --hx-red-line: rgba(227, 38, 54, 0.40);

  --hx-green-text: #4ADE80;
  --hx-green-tint: rgba(34, 197, 94, 0.13);

  --hx-bg: #0E0C0C;
  --hx-surface: #181415;
  --hx-surface-2: #211C1D;
  --hx-surface-3: #2C2526;
  --hx-surface-4: #3A3233;
  --hx-track: #4A4142;
  --hx-row-hover: #2A2324;
  --hx-border: #2B2425;
  --hx-border-soft: #231D1E;
  --hx-border-strong: #3D3536;
  --hx-text: #F5F1F0;
  --hx-text-2: #CFC7C5;
  --hx-text-3: #A39997;
  --hx-text-4: #8D8381;

  --hx-shadow-sm: 0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 6px 16px -10px rgba(0, 0, 0, 0.7);
  --hx-shadow-md: 0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 14px 30px -14px rgba(0, 0, 0, 0.8);
}

.hestia-root.dark {
  background-image: radial-gradient(60rem 26rem at 90% -8%, rgba(227, 38, 54, 0.13), transparent 62%);
}

/* ---------- 2. BASE ---------- */
.hestia-root ::selection, .hx-portal-scope ::selection { background: rgba(227, 38, 54, 0.28); }
.hestia-root h1, .hestia-root h2, .hestia-root h3, .hx-portal-scope h2, .hx-portal-scope h3 { letter-spacing: -0.015em; }
.hestia-root input::placeholder, .hestia-root textarea::placeholder,
.hx-portal-scope input::placeholder, .hx-portal-scope textarea::placeholder { color: var(--hx-text-4); opacity: 1; }

.hestia-root * { scrollbar-width: thin; scrollbar-color: var(--hx-surface-4) transparent; }
.hestia-root ::-webkit-scrollbar { width: 10px; height: 10px; }
.hestia-root ::-webkit-scrollbar-thumb { background: var(--hx-surface-4); border-radius: 9999px; border: 3px solid transparent; background-clip: padding-box; }
.hestia-root .scrollbar-hide::-webkit-scrollbar { display: none; }

.hestia-root .font-black, .hx-portal-scope .font-black { font-weight: 700; }
.hestia-root .font-extrabold, .hx-portal-scope .font-extrabold { font-weight: 700; }
.hestia-root .font-bold, .hx-portal-scope .font-bold { font-weight: 600; }

.hestia-root :is(button, a, select, [tabindex]):focus-visible,
.hx-portal-scope :is(button, a, select, [tabindex]):focus-visible {
  outline: 2px solid var(--hx-red);
  outline-offset: 2px;
}
.hestia-root :is(input, textarea):not([type="range"]):focus,
.hx-portal-scope :is(input, textarea):not([type="range"]):focus { box-shadow: 0 0 0 4px var(--hx-red-tint-2); }
.hestia-root :is(input, textarea):focus-visible,
.hx-portal-scope :is(input, textarea):focus-visible { outline: none; }
.hestia-root input[type="range"]:focus-visible { outline: 2px solid var(--hx-red); outline-offset: 4px; }
.hestia-root select, .hx-portal-scope select { -webkit-appearance: none; appearance: none; color-scheme: light; }
.hestia-root.dark select, .dark .hx-portal-scope select { color-scheme: dark; }
.hestia-root select option, .hx-portal-scope select option { background-color: #FFFFFF; color: #1C1917; }
.hestia-root.dark select option, .dark .hx-portal-scope select option { background-color: #1E191A; color: #F5F1F0; }

/* ---------- 3. REMAPEO DE NEUTROS (App + Portales) ---------- */
:is(.hestia-root, .hx-portal-scope) .bg-white { background-color: var(--hx-surface); }
:is(.hestia-root, .hx-portal-scope) .bg-gray-50 { background-color: var(--hx-surface-2); }
:is(.hestia-root, .hx-portal-scope) .bg-gray-100 { background-color: var(--hx-surface-3); }
:is(.hestia-root, .hx-portal-scope) .bg-gray-200 { background-color: var(--hx-surface-4); }
:is(.hestia-root, .hx-portal-scope) .bg-gray-300 { background-color: var(--hx-track); }
:is(.hestia-root, .hx-portal-scope) .bg-gray-800 { background-color: #262021; }
:is(.hestia-root, .hx-portal-scope) .bg-gray-900 { background-color: #1C1718; }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-gray-50:hover { background-color: var(--hx-surface-2); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-gray-100:hover { background-color: var(--hx-surface-3); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-gray-200:hover { background-color: var(--hx-surface-4); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-gray-300:hover { background-color: var(--hx-track); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-gray-800:hover { background-color: #302829; }
:is(.hestia-root, .hx-portal-scope) .border-gray-100 { border-color: var(--hx-border-soft); }
:is(.hestia-root, .hx-portal-scope) .border-gray-200 { border-color: var(--hx-border); }
:is(.hestia-root, .hx-portal-scope) .border-gray-300 { border-color: var(--hx-border-strong); }
:is(.hestia-root, .hx-portal-scope) .border-gray-700 { border-color: #3A3233; }
:is(.hestia-root, .hx-portal-scope) .hover\\:border-gray-300:hover { border-color: var(--hx-border-strong); }
:is(.hestia-root, .hx-portal-scope) .text-gray-400 { color: var(--hx-text-4); }
:is(.hestia-root, .hx-portal-scope) .text-gray-500 { color: var(--hx-text-3); }
:is(.hestia-root, .hx-portal-scope) .text-gray-600,
:is(.hestia-root, .hx-portal-scope) .text-gray-700 { color: var(--hx-text-2); }
:is(.hestia-root, .hx-portal-scope) .text-gray-800,
:is(.hestia-root, .hx-portal-scope) .text-gray-900 { color: var(--hx-text); }
:is(.hestia-root, .hx-portal-scope) .hover\\:text-gray-600:hover { color: var(--hx-text-2); }
:is(.hestia-root, .hx-portal-scope) .hover\\:text-gray-900:hover { color: var(--hx-text); }

.hestia-root.dark .bg-white:not([class*="dark:bg-"]) { background-color: #FFFFFF; }

:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:bg-gray-950 { background-color: var(--hx-bg); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:bg-gray-900 { background-color: var(--hx-surface); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:bg-gray-800 { background-color: var(--hx-surface-2); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:bg-gray-700 { background-color: var(--hx-surface-3); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:hover\\:bg-gray-800:hover { background-color: var(--hx-surface-2); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:hover\\:bg-gray-700:hover { background-color: var(--hx-surface-3); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:border-gray-800 { border-color: var(--hx-border); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:border-gray-700 { border-color: var(--hx-border-strong); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:hover\\:border-gray-700:hover { border-color: var(--hx-border-strong); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:text-white,
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:text-gray-100,
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:text-gray-200 { color: var(--hx-text); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:text-gray-300 { color: var(--hx-text-2); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:text-gray-400 { color: var(--hx-text-3); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:text-gray-500 { color: var(--hx-text-4); }
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:hover\\:text-white:hover,
:is(.hestia-root.dark, .dark .hx-portal-scope) .dark\\:hover\\:text-gray-200:hover { color: var(--hx-text); }

/* ---------- 3c. REMAPEO SEMÁNTICO ---------- */
:is(.hestia-root, .hx-portal-scope) .text-\\[\\#E32636\\] { color: var(--hx-red-text); }
:is(.hestia-root, .hx-portal-scope) .hover\\:text-\\[\\#E32636\\]:hover { color: var(--hx-red-text); }
:is(.hestia-root, .hx-portal-scope) .hover\\:text-red-500:hover { color: var(--hx-red-text); }
:is(.hestia-root, .hx-portal-scope) .text-green-500,
:is(.hestia-root, .hx-portal-scope) .hover\\:text-green-500:hover { color: var(--hx-green-text); }
:is(.hestia-root, .hx-portal-scope) .bg-red-500 { background-color: var(--hx-red); }
:is(.hestia-root, .hx-portal-scope) .bg-red-600 { background-color: var(--hx-red-600); }
:is(.hestia-root, .hx-portal-scope) .border-red-500 { border-color: var(--hx-red); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-red-700:hover { background-color: var(--hx-red-600); }
:is(.hestia-root, .hx-portal-scope) .bg-red-500\\/10,
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-red-500\\/10:hover { background-color: var(--hx-red-tint); }
:is(.hestia-root, .hx-portal-scope) .bg-red-500\\/15 { background-color: var(--hx-red-tint-2); }
:is(.hestia-root, .hx-portal-scope) .border-red-500\\/30 { border-color: var(--hx-red-line); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-\\[\\#E32636\\]:hover { background-color: var(--hx-red); }
:is(.hestia-root, .hx-portal-scope) .bg-green-500\\/10 { background-color: var(--hx-green-tint); }
:is(.hestia-root, .hx-portal-scope) .hover\\:text-blue-500:hover { color: var(--hx-text); }
:is(.hestia-root, .hx-portal-scope) .hover\\:bg-blue-500\\/15:hover { background-color: var(--hx-surface-4); }
:is(.hestia-root, .hx-portal-scope) .hover\\:text-white:hover { color: #FFFFFF; }

/* ---------- 4. TARJETAS ---------- */
.hestia-root .hx-card {
  box-shadow: var(--hx-shadow-sm);
  transition: box-shadow 0.25s var(--hx-ease), border-color 0.25s var(--hx-ease), transform 0.25s var(--hx-ease);
}
.hestia-root .hx-card-hover:hover {
  border-color: var(--hx-red-line);
  box-shadow: 0 14px 32px -16px var(--hx-red-glow);
  transform: translateY(-2px);
}
.hestia-root .hx-panel-income {
  position: relative;
  overflow: hidden;
  border-color: rgba(22, 163, 74, 0.28);
  background-image: linear-gradient(155deg, rgba(22, 163, 74, 0.09) 0%, transparent 48%);
  box-shadow: 0 14px 34px -22px rgba(22, 163, 74, 0.45), var(--hx-shadow-sm);
}
.hestia-root .hx-panel-expense {
  position: relative;
  overflow: hidden;
  border-color: rgba(227, 38, 54, 0.28);
  background-image: linear-gradient(155deg, rgba(227, 38, 54, 0.09) 0%, transparent 48%);
  box-shadow: 0 14px 34px -22px rgba(227, 38, 54, 0.45), var(--hx-shadow-sm);
}
.hestia-root .hx-goal-card {
  position: relative;
  overflow: hidden;
  box-shadow: 0 12px 30px -20px rgba(28, 25, 23, 0.25), var(--hx-shadow-sm);
}
.hestia-root .hx-goal-track {
  width: 100%;
  height: 0.65rem;
  border-radius: 9999px;
  overflow: hidden;
  background-color: var(--hx-surface-3);
}
.hestia-root .hx-goal-fill {
  height: 100%;
  border-radius: 9999px;
  transition: width 0.6s var(--hx-ease), background-color 0.3s ease;
}

/* ---------- 5. BOTONES PRIMARIOS ---------- */
:is(.hestia-root, .hx-portal-scope) :is(button[class*="bg-[#E32636]"], button[class*="bg-green-600"]):not([class*="rounded-full"]) {
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.22) inset, 0 8px 16px -8px var(--hx-red-glow);
  transition: transform 0.18s var(--hx-ease), box-shadow 0.25s var(--hx-ease), background-color 0.2s, opacity 0.2s;
}
:is(.hestia-root, .hx-portal-scope) button[class*="bg-green-600"]:not([class*="rounded-full"]) {
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.22) inset, 0 8px 16px -8px rgba(22, 163, 74, 0.55);
}
:is(.hestia-root, .hx-portal-scope) :is(button[class*="bg-[#E32636]"], button[class*="bg-green-600"]):not([class*="rounded-full"]):not(:disabled):not(.cursor-not-allowed):hover {
  transform: translateY(-1px);
}
:is(.hestia-root, .hx-portal-scope) :is(button[class*="bg-[#E32636]"], button[class*="bg-green-600"]):not([class*="rounded-full"]):not(:disabled):not(.cursor-not-allowed):active {
  transform: scale(0.97);
}
:is(.hestia-root, .hx-portal-scope) button.cursor-not-allowed { box-shadow: none; }

/* ---------- 5b. SELECTORES DESPLEGABLES DE BOTÓN COMPLETO ---------- */
.hx-select-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.55rem 0.9rem;
  border-radius: 0.95rem;
  background-color: var(--hx-surface-3);
  border: 1px solid var(--hx-border-strong);
  cursor: pointer;
  user-select: none;
  transition: border-color 0.2s var(--hx-ease), background-color 0.2s var(--hx-ease), box-shadow 0.2s var(--hx-ease);
}
.hx-select-pill:hover {
  border-color: var(--hx-red);
}
.hx-select-pill.is-income:hover {
  border-color: var(--hx-green);
}
.hx-select-pill:focus-within {
  border-color: var(--hx-red);
  box-shadow: 0 0 0 3px var(--hx-red-tint-2);
}
.hx-select-pill.is-income:focus-within {
  border-color: var(--hx-green);
  box-shadow: 0 0 0 3px var(--hx-green-tint);
}
.hx-select-pill-content {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  pointer-events: none;
  white-space: nowrap;
}
.hx-select-pill-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 0.2rem;
  color: var(--hx-text-4);
  pointer-events: none;
  flex-shrink: 0;
}
.hx-select-pill-native {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
  z-index: 2;
  margin: 0;
  padding: 0;
  border: 0;
  -webkit-appearance: none;
  appearance: none;
}

/* ---------- 6. BARRA DE MARCA ---------- */
.hestia-root .hx-brand-bar { position: relative; }
.hestia-root .hx-brand-bar::after {
  content: "";
  position: absolute;
  left: 0; right: 0; bottom: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.4), transparent);
  pointer-events: none;
}

/* ---------- 7. NAVEGACIÓN LATERAL ---------- */
.hestia-root .hx-sidebar { background-image: linear-gradient(180deg, var(--hx-red-tint), transparent 240px); }
.hestia-root .hx-nav-item {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0.75rem 0.5rem 0.5rem;
  border-radius: 1rem;
  font-size: 0.875rem;
  font-weight: 600;
  text-align: left;
  color: var(--hx-text-2);
  transition: background-color 0.2s var(--hx-ease), color 0.2s var(--hx-ease);
}
.hestia-root .hx-nav-icon {
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 0.75rem;
  color: var(--hx-text-4);
  transition: background-color 0.25s var(--hx-ease), color 0.2s, box-shadow 0.25s var(--hx-ease), transform 0.25s var(--hx-ease);
}
.hestia-root .hx-nav-item:hover { background-color: var(--hx-surface-3); color: var(--hx-text); }
.hestia-root .hx-nav-item:hover .hx-nav-icon { color: var(--hx-text-2); }
.hestia-root .hx-nav-item.is-active {
  color: var(--hx-text);
  background-image: linear-gradient(90deg, var(--hx-red-tint-2), var(--hx-red-tint) 55%, transparent);
}
.hestia-root .hx-nav-item.is-active::before {
  content: "";
  position: absolute;
  left: -0.75rem;
  top: 22%;
  bottom: 22%;
  width: 4px;
  border-radius: 0 4px 4px 0;
  background: var(--hx-red);
  box-shadow: 0 0 14px var(--hx-red-glow);
}
.hestia-root .hx-nav-item.is-active .hx-nav-icon {
  background-color: var(--hx-red);
  color: #FFFFFF;
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.25) inset, 0 8px 16px -6px var(--hx-red-glow);
}

/* ---------- 8. TARJETA "BRASA" (sidebar) ---------- */
.hestia-root .hx-ember-card {
  position: relative;
  overflow: hidden;
  margin: 0.75rem;
  padding: 1rem;
  border-radius: 1.25rem;
  color: #F5F1F0;
  background:
    radial-gradient(120% 140% at 100% 0%, rgba(227, 38, 54, 0.55), rgba(227, 38, 54, 0) 62%),
    linear-gradient(165deg, #2A1E1F 0%, #151011 100%);
  border: 1px solid rgba(255, 255, 255, 0.07);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.07) inset, 0 16px 30px -18px var(--hx-red-glow);
}
.hestia-root .hx-ember-card .hx-mark { position: absolute; right: 0.75rem; bottom: 0.55rem; width: 3.75rem; height: 3.75rem; color: #FFFFFF; opacity: 0.2; pointer-events: none; transform: rotate(-8deg); }
.hestia-root .hx-ember-label { font-size: 0.625rem; letter-spacing: 0.14em; text-transform: uppercase; font-weight: 600; color: rgba(255, 255, 255, 0.62); }
.hestia-root .hx-ember-value { position: relative; margin-top: 0.25rem; font-size: 1.25rem; font-weight: 700; letter-spacing: -0.02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hestia-root .hx-ember-value.is-pos { color: #4ADE80; }
.hestia-root .hx-ember-value.is-neg { color: #FF8F99; }
.hestia-root .hx-ember-foot { position: relative; margin-top: 0.75rem; padding-top: 0.6rem; border-top: 1px solid rgba(255, 255, 255, 0.1); font-size: 0.625rem; font-weight: 600; color: rgba(255, 255, 255, 0.5); }

/* ---------- 9. NAVEGACIÓN INFERIOR MÓVIL ---------- */
.hestia-root .hestia-mobile-nav.hx-mobile-nav {
  left: 0.75rem !important;
  right: 0.75rem !important;
  width: auto !important;
  bottom: calc(0.6rem + env(safe-area-inset-bottom, 0px)) !important;
  padding: 0.35rem;
  gap: 0.25rem;
  border: 1px solid var(--hx-border);
  border-radius: 1.5rem;
  background-color: var(--hx-surface);
  background-color: color-mix(in srgb, var(--hx-surface) 80%, transparent);
  -webkit-backdrop-filter: blur(18px) saturate(1.5);
  backdrop-filter: blur(18px) saturate(1.5);
  box-shadow: 0 20px 40px -16px rgba(0, 0, 0, 0.4), 0 2px 6px rgba(0, 0, 0, 0.08);
}
.hestia-root .hx-tab {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  padding: 0.4rem 0.25rem;
  border-radius: 1rem;
  font-size: 0.625rem;
  font-weight: 600;
  color: var(--hx-text-4);
  transition: color 0.2s var(--hx-ease);
}
.hestia-root .hx-tab-icon {
  display: grid;
  place-items: center;
  width: 3.25rem;
  height: 1.8rem;
  border-radius: 9999px;
  transition: background-color 0.25s var(--hx-ease), transform 0.25s var(--hx-ease);
}
.hestia-root .hx-tab.is-active { color: var(--hx-red-text); }
.hestia-root .hx-tab.is-active .hx-tab-icon { background-color: var(--hx-red-tint-2); transform: translateY(-1px); }
.hestia-root .hx-tab:active .hx-tab-icon { transform: scale(0.9); }

/* ---------- 10. HÉROE DE BALANCE GENERAL ---------- */
.hestia-root .hx-hero {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  padding: 1.25rem;
  border-radius: 1.75rem;
  color: #F5F1F0;
  background:
    radial-gradient(120% 130% at 100% -10%, rgba(227, 38, 54, 0.62) 0%, rgba(227, 38, 54, 0) 58%),
    radial-gradient(80% 100% at -10% 120%, rgba(203, 26, 41, 0.30) 0%, rgba(203, 26, 41, 0) 60%),
    linear-gradient(165deg, #2A1E1F 0%, #151011 100%);
  border: 1px solid rgba(255, 255, 255, 0.07);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.08) inset, 0 26px 50px -26px var(--hx-red-glow), 0 12px 24px -16px rgba(0, 0, 0, 0.5);
}
.hestia-root .hx-hero .hx-mark {
  position: absolute;
  right: 1.25rem;
  bottom: 0.25rem;
  width: 9rem;
  height: 9rem;
  color: #FFFFFF;
  opacity: 0.1;
  z-index: -1;
  pointer-events: none;
  transform: rotate(-6deg);
}
.hestia-root .hx-mark * { stroke-width: 1.2; }
.hestia-root .hx-hero-top { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 0.75rem; }
.hestia-root .hx-eyebrow { font-size: 0.6875rem; letter-spacing: 0.14em; text-transform: uppercase; font-weight: 600; color: rgba(255, 255, 255, 0.62); }
.hestia-root .hx-hero-title { margin-top: 0.15rem; font-size: 1.125rem; font-weight: 700; color: #FFFFFF; }
.hestia-root .hx-hero-sub { margin-top: 0.1rem; font-size: 0.75rem; color: rgba(255, 255, 255, 0.62); }
.hestia-root .hx-glass-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.45rem;
  padding: 0.5rem 0.85rem;
  border-radius: 0.9rem;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  cursor: pointer;
  user-select: none;
  transition: background-color 0.2s, border-color 0.2s;
}
.hestia-root .hx-glass-select:hover { background: rgba(255, 255, 255, 0.13); }
.hestia-root .hx-glass-select:focus-within { border-color: rgba(255, 255, 255, 0.55); }
.hestia-root .hx-glass-select .hx-glass-label { font-size: 0.75rem; font-weight: 600; color: rgba(255, 255, 255, 0.68); white-space: nowrap; }
.hestia-root .hx-glass-select .hx-glass-value { font-size: 0.8125rem; font-weight: 700; color: #FFFFFF; white-space: nowrap; }
.hestia-root .hx-glass-select .hx-caret { color: rgba(255, 255, 255, 0.7); pointer-events: none; flex-shrink: 0; margin-left: 0.15rem; }

.hestia-root .hx-hero-balance { margin-top: 1.25rem; }
.hestia-root .hx-hero-amount { margin-top: 0.3rem; font-size: clamp(2rem, 8vw, 3.1rem); line-height: 1.02; font-weight: 700; letter-spacing: -0.035em; color: #FFFFFF; overflow-wrap: anywhere; }
.hestia-root .hx-hero-amount.is-neg { color: #FF8F99; }
.hestia-root .hx-hero.is-center { text-align: center; padding: 1.75rem 1.25rem; }
.hestia-root .hx-hero.is-center .hx-hero-amount { font-size: clamp(2.2rem, 9vw, 3.6rem); }

.hestia-root .hx-flow { margin-top: 1.25rem; }
.hestia-root .hx-flow-bar { display: flex; height: 0.5rem; gap: 3px; border-radius: 9999px; overflow: hidden; background: rgba(255, 255, 255, 0.1); }
.hestia-root .hx-flow-in, .hestia-root .hx-flow-out { height: 100%; border-radius: 9999px; transition: width 0.7s var(--hx-ease); }
.hestia-root .hx-flow-in { background: linear-gradient(90deg, #16A34A, #4ADE80); }
.hestia-root .hx-flow-out { background: linear-gradient(90deg, #E32636, #FF5C6C); }
.hestia-root .hx-flow-legend { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem 0.75rem; margin-top: 0.9rem; }
.hestia-root .hx-stat-label { display: flex; align-items: center; gap: 0.4rem; font-size: 0.6875rem; font-weight: 600; color: rgba(255, 255, 255, 0.62); }
.hestia-root .hx-dot { width: 0.5rem; height: 0.5rem; border-radius: 9999px; flex-shrink: 0; }
.hestia-root .hx-dot.is-in { background: #4ADE80; }
.hestia-root .hx-dot.is-out { background: #FF5C6C; }
.hestia-root .hx-dot.is-net { background: rgba(255, 255, 255, 0.7); }
.hestia-root .hx-stat-value { margin-top: 0.15rem; font-size: clamp(0.8rem, 3.6vw, 1rem); font-weight: 700; letter-spacing: -0.015em; color: #FFFFFF; white-space: nowrap; }
.hestia-root .hx-hero.is-center .hx-flow-legend { text-align: left; }

/* ---------- 11. FILAS DE MOVIMIENTOS ---------- */
.hestia-root .hx-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 0.875rem;
  border-radius: 1.125rem;
  border: 1px solid var(--hx-border-soft);
  background-color: var(--hx-surface-2);
  transition: background-color 0.2s var(--hx-ease), border-color 0.2s var(--hx-ease), box-shadow 0.25s var(--hx-ease), transform 0.25s var(--hx-ease);
}
.hestia-root .hx-row.is-inset { background-color: var(--hx-surface); border-color: var(--hx-border-soft); }
.hestia-root .hx-row:hover { background-color: var(--hx-row-hover); border-color: var(--hx-border); box-shadow: var(--hx-shadow-md); transform: translateY(-1px); }
.hestia-root .hx-avatar { display: grid; place-items: center; width: 2.5rem; height: 2.5rem; flex-shrink: 0; border-radius: 0.875rem; font-size: 0.95rem; font-weight: 700; text-transform: uppercase; }
.hestia-root .hx-avatar.is-expense { background-color: var(--hx-red-tint-2); color: var(--hx-red-text); }
.hestia-root .hx-avatar.is-income { background-color: var(--hx-green-tint); color: var(--hx-green-text); }
.hestia-root .hx-row-main { flex: 1 1 auto; min-width: 0; }
.hestia-root .hx-row-title { font-size: 0.875rem; font-weight: 600; color: var(--hx-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hestia-root .hx-row-meta { margin-top: 0.15rem; font-size: 0.6875rem; color: var(--hx-text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hestia-root .hx-row-meta .is-expense { color: var(--hx-red-text); font-weight: 600; }
.hestia-root .hx-row-meta .is-income { color: var(--hx-green-text); font-weight: 600; }
.hestia-root .hx-row-end { display: flex; align-items: center; gap: 0.65rem; flex-shrink: 0; }
.hestia-root .hx-amount { font-size: 0.9375rem; font-weight: 700; letter-spacing: -0.015em; white-space: nowrap; }
.hestia-root .hx-amount.is-expense { color: var(--hx-red-text); }
.hestia-root .hx-amount.is-income { color: var(--hx-green-text); }
.hestia-root .hx-row-actions { display: flex; align-items: center; gap: 0.35rem; opacity: 1; transform: none; }
.hestia-root .hx-icon-btn {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: 0.625rem;
  background-color: var(--hx-surface-3);
  border: 1px solid var(--hx-border);
  color: var(--hx-text-2);
  transition: background-color 0.2s, color 0.2s, border-color 0.2s, transform 0.15s;
}
.hestia-root .hx-icon-btn:hover { background-color: var(--hx-surface-4); border-color: var(--hx-border-strong); color: var(--hx-text); }
.hestia-root .hx-icon-btn.is-danger { color: var(--hx-red-text); }
.hestia-root .hx-icon-btn.is-danger:hover { background-color: var(--hx-red-tint-2); border-color: var(--hx-red-line); color: var(--hx-red-text); }
.hestia-root .hx-icon-btn:active { transform: scale(0.92); }

@media (max-width: 639px) {
  .hestia-root .hx-row { flex-wrap: wrap; }
  .hestia-root .hx-row-end { margin-left: auto; gap: 0.5rem; }
  .hestia-root .hx-row-meta { white-space: normal; line-height: 1.35; }
  .hestia-root .hx-hero { padding: 1.1rem; }
}

/* ---------- 12. ESTADOS VACÍOS COMPACTOS ---------- */
.hestia-root .hx-empty-compact {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.85rem 1rem;
  border-radius: 1rem;
  background-color: var(--hx-surface-2);
  border: 1px dashed var(--hx-border-strong);
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--hx-text-3);
  text-align: center;
}
.hestia-root .hx-empty-dot {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 9999px;
  flex-shrink: 0;
}
.hestia-root .hx-empty-dot.is-income { background-color: var(--hx-green); }
.hestia-root .hx-empty-dot.is-expense { background-color: var(--hx-red); }

/* ---------- 13. TARJETA DE TOTAL (analítica) ---------- */
.hestia-root .hx-total-card { position: relative; isolation: isolate; }
.hestia-root .hx-total-card::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    radial-gradient(90% 130% at 100% 0%, rgba(255, 255, 255, 0.20), transparent 55%),
    radial-gradient(70% 110% at 0% 100%, rgba(0, 0, 0, 0.16), transparent 60%);
  pointer-events: none;
}
.hestia-root .hx-total-card .hx-mark { position: absolute; right: 1rem; bottom: 0.65rem; width: 4.25rem; height: 4.25rem; color: #FFFFFF; opacity: 0.26; z-index: -1; pointer-events: none; }
.hestia-root .hx-total-card > .relative { display: flex; flex-direction: column; justify-content: space-between; min-height: 6.25rem; }
.hestia-root .hx-total-card.is-expense { box-shadow: 0 18px 34px -18px var(--hx-red-glow); }
.hestia-root .hx-total-card.is-income { box-shadow: 0 18px 34px -18px rgba(22, 163, 74, 0.6); }

/* ---------- 14. MODALES Y BACKDROP DE PANTALLA COMPLETA ---------- */
.hx-backdrop {
  position: fixed !important;
  top: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  left: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  height: 100dvh !important;
  margin: 0 !important;
  padding: 1rem !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  background-color: rgba(10, 8, 9, 0.72) !important;
  -webkit-backdrop-filter: blur(10px) saturate(1.15) !important;
  backdrop-filter: blur(10px) saturate(1.15) !important;
  box-shadow: inset 0 0 140px rgba(0, 0, 0, 0.65) !important;
  animation: hx-fade 0.2s ease-out both;
}
.hx-modal {
  box-shadow: inset 0 2px 0 var(--hx-red), 0 32px 80px -20px rgba(0, 0, 0, 0.65);
  animation: hx-pop 0.3s var(--hx-ease) both;
}
.hx-modal.is-income { box-shadow: inset 0 2px 0 var(--hx-green), 0 32px 80px -20px rgba(0, 0, 0, 0.65); }

/* ---------- 15. TOAST ---------- */
.hestia-root .hx-toast {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.75rem 1rem 0.75rem 1.1rem;
  border-radius: 1rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: #F5F1F0;
  background-color: rgba(24, 20, 21, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.08);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  box-shadow: 0 20px 40px -14px rgba(0, 0, 0, 0.6);
  animation: hx-toast-in 0.4s var(--hx-ease) both;
}
.hestia-root .hx-toast::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--hx-green); }
.hestia-root .hx-toast.is-error::before { background: var(--hx-red); }
.hestia-root .hx-toast.is-info::before { background: #60A5FA; }

/* ---------- 16. GRÁFICOS ---------- */
.hestia-root .hx-donut { box-shadow: 0 10px 24px -12px rgba(0, 0, 0, 0.35); transition: transform 0.25s var(--hx-ease); }
.hestia-root .hx-donut-hole { background-color: var(--hx-surface); }
.hestia-root .hx-chart-label { fill: var(--hx-text-4); font-weight: 600; }
.hestia-root .hx-chart-axis { stroke: var(--hx-border-strong); }
.hestia-root .hx-chart-grid { stroke: var(--hx-border); stroke-dasharray: 3 5; }
.hestia-root .hx-hbar-track {
  width: 100%;
  height: 0.5rem;
  border-radius: 9999px;
  overflow: hidden;
  background-color: var(--hx-surface-3);
}
.hestia-root .hx-hbar-fill {
  height: 100%;
  border-radius: 9999px;
  transition: width 0.6s var(--hx-ease);
}

/* ---------- 17. MOVIMIENTO ---------- */
@keyframes hx-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
@keyframes hx-pop { from { opacity: 0; transform: translateY(14px) scale(0.97); } to { opacity: 1; transform: none; } }
@keyframes hx-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes hx-toast-in { from { opacity: 0; transform: translateY(12px) scale(0.96); } to { opacity: 1; transform: none; } }
.hestia-root .animate-in { animation: hx-rise 0.45s var(--hx-ease) both; }
.hestia-root .hx-rise { animation: hx-rise 0.45s var(--hx-ease) both; animation-delay: calc(var(--i, 0) * 45ms); }

@media (prefers-reduced-motion: reduce) {
  .hestia-root *, .hestia-root *::before, .hestia-root *::after,
  .hx-backdrop, .hx-modal {
    animation-duration: 0.001ms !important;
    animation-delay: 0ms !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}

.hestia-root .hx-donut-label { font-size: 0.5625rem; letter-spacing: 0.12em; text-transform: uppercase; font-weight: 600; color: var(--hx-text-4); }
.hestia-root .hx-donut-value { margin-top: 0.15rem; font-size: 0.8125rem; font-weight: 700; letter-spacing: -0.01em; line-height: 1.1; color: var(--hx-text); }
.hestia-root .hx-stagger > .hx-rise:nth-child(1) { animation-delay: 0.06s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(2) { animation-delay: 0.10s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(3) { animation-delay: 0.14s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(4) { animation-delay: 0.18s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(5) { animation-delay: 0.22s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(6) { animation-delay: 0.26s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(7) { animation-delay: 0.30s; }
.hestia-root .hx-stagger > .hx-rise:nth-child(n+8) { animation-delay: 0.34s; }

.hestia-root.hestia-root { background-color: var(--hx-bg); color: var(--hx-text); }
.hestia-root.dark.dark { background-color: var(--hx-bg); color: var(--hx-text); }
`;

// ============================================================================
// COMPONENTE SELECTOR DE BOTÓN COMPLETO (DESPLIEGA AL TOCAR CUALQUIER ZONA)
// ============================================================================
function FullSelectPill({
  value,
  onChange,
  options,
  ariaLabel,
  prefixLabel,
  leadingIcon,
  tone,
  glassMode
}) {
  const selectedOpt = options.find((opt) => opt.value === value) || options[0];
  const displayLabel = selectedOpt ? selectedOpt.label : '';

  if (glassMode) {
    return React.createElement(
      'div',
      { className: 'hx-glass-select' },
      React.createElement(
        'div',
        { className: 'hx-select-pill-content' },
        leadingIcon,
        prefixLabel && React.createElement('span', { className: 'hx-glass-label' }, prefixLabel),
        React.createElement('span', { className: 'hx-glass-value' }, displayLabel)
      ),
      React.createElement(ChevronDown, { size: 14, className: 'hx-caret' }),
      React.createElement(
        'select',
        {
          value: value,
          onChange: (e) => onChange(e.target.value),
          'aria-label': ariaLabel,
          className: 'hx-select-pill-native'
        },
        options.map((opt) =>
          React.createElement(
            'option',
            { key: opt.value, value: opt.value, disabled: Boolean(opt.disabled) },
            opt.label
          )
        )
      )
    );
  }

  return React.createElement(
    'div',
    {
      style: { padding: '0.55rem 0.9rem' },
      className: `hx-select-pill ${tone === 'income' ? 'is-income' : ''}`
    },
    React.createElement(
      'div',
      { className: 'hx-select-pill-content' },
      leadingIcon,
      prefixLabel &&
        React.createElement(
          'span',
          { className: 'text-xs font-bold text-gray-500 dark:text-gray-400' },
          prefixLabel
        ),
      React.createElement(
        'span',
        { className: 'text-xs font-bold text-gray-900 dark:text-white' },
        displayLabel
      )
    ),
    React.createElement(
      'span',
      { className: 'hx-select-pill-chevron', 'aria-hidden': 'true' },
      React.createElement(ChevronDown, { size: 14 })
    ),
    React.createElement(
      'select',
      {
        value: value,
        onChange: (e) => onChange(e.target.value),
        'aria-label': ariaLabel,
        className: 'hx-select-pill-native'
      },
      options.map((opt) =>
        React.createElement(
          'option',
          { key: opt.value, value: opt.value, disabled: Boolean(opt.disabled) },
          opt.label
        )
      )
    )
  );
}

// ============================================================================
// COMPONENTE PRINCIPAL: APP
// ============================================================================
function App() {
  const [isLoading, setIsLoading] = useState(true);

  // Preferencias de UI persistentes (modo oscuro activado por defecto)
  const [darkMode, setDarkMode] = useLocalDB('hestia_dark_mode', true);
  const [decimals, setDecimals] = useLocalDB('hestia_decimals', 0);
  const [appScale, setAppScale] = useLocalDB('hestia_scale', 16);
  const [showSpendingGoal, setShowSpendingGoal] = useLocalDB('hestia_show_spending_goal', true);
  const [sidebarExpenseFilter, setSidebarExpenseFilter] = useLocalDB('hestia_sidebar_expense_filter', 'mes');
  const [spendingGoal, setSpendingGoal] = useLocalDB('hestia_spending_goal', () => ({
    amount: 0,
    period: 'mes',
    hours: 24,
    startDate: getTodayLocalISO(),
    endDate: getTodayLocalISO()
  }));

  // Navegación principal
  const [activeTab, setActiveTab] = useState('inicio');
  const [showAbout, setShowAbout] = useState(false);
  const [logoHeaderError, setLogoHeaderError] = useState(false);
  const [logoInfoError, setLogoInfoError] = useState(false);

  // Datos principales con migración automática de esquema
  const [expenses, setExpenses] = useLocalDB('hestia_expenses', [], (arr) =>
    Array.isArray(arr) ? arr.map((item) => migrateTransactionRecord(item, 'expense')) : []
  );
  const [incomes, setIncomes] = useLocalDB('hestia_incomes', [], (arr) =>
    Array.isArray(arr) ? arr.map((item) => migrateTransactionRecord(item, 'income')) : []
  );
  const [funds, setFunds] = useLocalDB('hestia_funds', []);
  const [categories, setCategories] = useLocalDB('hestia_categories', DEFAULT_CATEGORIES);
  const [methods, setMethods] = useLocalDB('hestia_methods', DEFAULT_METHODS);
  const [responsibles, setResponsibles] = useLocalDB('hestia_responsibles', DEFAULT_RESPONSIBLES);
  const [incomeSources, setIncomeSources] = useLocalDB(
    'hestia_income_sources',
    () => buildDefaultIncomeSources(DEFAULT_METHODS),
    (raw) => migrateIncomeSources(raw, methods)
  );

  // Modales de transacciones (Gastos e Ingresos)
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseToEdit, setExpenseToEdit] = useState(null);

  const [isIncomeModalOpen, setIsIncomeModalOpen] = useState(false);
  const [incomeToEdit, setIncomeToEdit] = useState(null);
  const [incomeDefaultMethod, setIncomeDefaultMethod] = useState(null);

  // Sistema global de confirmación y notificaciones (reemplaza alert/confirm nativos)
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, type) => {
    setToast({ id: Date.now(), message: message, type: type || 'success' });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const requestConfirm = useCallback((opts) => {
    setConfirmDialog({
      title: opts.title,
      message: opts.message,
      confirmLabel: opts.confirmLabel || 'Confirmar',
      danger: opts.danger !== undefined ? opts.danger : true,
      onConfirm: opts.onConfirm
    });
  }, []);

  // Pantalla de carga breve inicial
  useEffect(() => {
    const timer = setTimeout(() => setIsLoading(false), 900);
    return () => clearTimeout(timer);
  }, []);

  // Sincronización de clase dark en documento
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Formateador monetario global memoizado
  const formatMoney = useCallback(
    (val) => {
      const num = Number(val) || 0;
      const sign = num < 0 && Number(Math.abs(num).toFixed(decimals)) > 0 ? '-' : '';
      return `${sign}$${Math.abs(num).toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      })}`;
    },
    [decimals]
  );

  // Cálculo unificado de saldo por cuenta (fondos/ajustes + ingresos - gastos)
  const calculateAccountBalance = useCallback(
    (accountName) => {
      const totalFunds = funds
        .filter((f) => f.method === accountName)
        .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
      const totalIncomes = incomes
        .filter((i) => i.method === accountName)
        .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
      const totalExpenses = expenses
        .filter((e) => e.method === accountName)
        .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
      return totalFunds + totalIncomes - totalExpenses;
    },
    [funds, incomes, expenses]
  );

  // --- Handlers CRUD Gastos ---
  const openExpenseModal = useCallback((expense) => {
    setExpenseToEdit(expense || null);
    setIsExpenseModalOpen(true);
  }, []);

  const closeExpenseModal = useCallback(() => {
    setExpenseToEdit(null);
    setIsExpenseModalOpen(false);
  }, []);

  const handleSaveExpense = useCallback(
    (expenseData) => {
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      if (expenseToEdit) {
        setExpenses((prev) =>
          prev.map((ex) =>
            ex.id === expenseData.id
              ? Object.assign({}, expenseData, {
                  createdAt: ex.createdAt || nowIso,
                  updatedAt: nowIso,
                  timestamp: ex.timestamp || nowMs,
                  lastModified: nowMs
                })
              : ex
          )
        );
        showToast('Gasto actualizado correctamente', 'success');
      } else {
        setExpenses((prev) => [
          Object.assign({}, expenseData, {
            createdAt: nowIso,
            updatedAt: nowIso,
            timestamp: nowMs,
            lastModified: nowMs
          }),
          ...prev
        ]);
        showToast('Gasto registrado correctamente', 'success');
      }
      closeExpenseModal();
    },
    [expenseToEdit, setExpenses, showToast, closeExpenseModal]
  );

  const handleDeleteExpense = useCallback(
    (id) => {
      requestConfirm({
        title: 'Eliminar Gasto',
        message:
          '¿Desea eliminar este registro de gasto permanentemente? El saldo de la cuenta asociada se recalculará.',
        confirmLabel: 'Eliminar',
        danger: true,
        onConfirm: () => {
          setExpenses((prev) => prev.filter((ex) => ex.id !== id));
          showToast('Gasto eliminado', 'success');
        }
      });
    },
    [requestConfirm, setExpenses, showToast]
  );

  // --- Handlers CRUD Ingresos ---
  const openIncomeModal = useCallback((income, preferredMethod) => {
    setIncomeToEdit(income || null);
    setIncomeDefaultMethod(preferredMethod || null);
    setIsIncomeModalOpen(true);
  }, []);

  const closeIncomeModal = useCallback(() => {
    setIncomeToEdit(null);
    setIncomeDefaultMethod(null);
    setIsIncomeModalOpen(false);
  }, []);

  const handleSaveIncome = useCallback(
    (incomeData) => {
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      if (incomeToEdit) {
        setIncomes((prev) =>
          prev.map((inc) =>
            inc.id === incomeData.id
              ? Object.assign({}, incomeData, {
                  createdAt: inc.createdAt || nowIso,
                  updatedAt: nowIso,
                  timestamp: inc.timestamp || nowMs,
                  lastModified: nowMs
                })
              : inc
          )
        );
        showToast(`Ingreso actualizado en cuenta ${incomeData.method}`, 'success');
      } else {
        setIncomes((prev) => [
          Object.assign({}, incomeData, {
            createdAt: nowIso,
            updatedAt: nowIso,
            timestamp: nowMs,
            lastModified: nowMs
          }),
          ...prev
        ]);
        showToast(`Ingreso sumado a ${incomeData.method}`, 'success');
      }
      closeIncomeModal();
    },
    [incomeToEdit, setIncomes, showToast, closeIncomeModal]
  );

  const handleDeleteIncome = useCallback(
    (id) => {
      requestConfirm({
        title: 'Eliminar Ingreso',
        message:
          '¿Desea eliminar este registro de ingreso permanentemente? El saldo de la cuenta asociada se ajustará.',
        confirmLabel: 'Eliminar',
        danger: true,
        onConfirm: () => {
          setIncomes((prev) => prev.filter((inc) => inc.id !== id));
          showToast('Ingreso eliminado', 'success');
        }
      });
    },
    [requestConfirm, setIncomes, showToast]
  );

  // --- Importación segura de perfil JSON ---
  const handleImportProfileData = useCallback(
    (importedData) => {
      const migratedMethods =
        Array.isArray(importedData.methods) && importedData.methods.length > 0
          ? importedData.methods
          : DEFAULT_METHODS;

      const migratedCategories =
        Array.isArray(importedData.categories) && importedData.categories.length > 0
          ? importedData.categories
          : DEFAULT_CATEGORIES;

      const migratedResponsibles =
        Array.isArray(importedData.responsibles) && importedData.responsibles.length > 0
          ? importedData.responsibles
          : DEFAULT_RESPONSIBLES;

      const migratedSources = migrateIncomeSources(importedData.incomeSources, migratedMethods);

      const migratedIncomes = Array.isArray(importedData.incomes)
        ? importedData.incomes.map((item) => migrateTransactionRecord(item, 'income'))
        : [];

      const migratedExpenses = Array.isArray(importedData.expenses)
        ? importedData.expenses.map((item) => migrateTransactionRecord(item, 'expense'))
        : [];

      const migratedFunds = Array.isArray(importedData.funds) ? importedData.funds : [];

      setMethods(migratedMethods);
      setCategories(migratedCategories);
      setResponsibles(migratedResponsibles);
      setIncomeSources(migratedSources);
      setIncomes(migratedIncomes);
      setExpenses(migratedExpenses);
      setFunds(migratedFunds);

      if (importedData.preferences) {
        if (typeof importedData.preferences.darkMode === 'boolean') {
          setDarkMode(importedData.preferences.darkMode);
        }
        if (typeof importedData.preferences.decimals === 'number') {
          setDecimals(importedData.preferences.decimals);
        }
        if (typeof importedData.preferences.appScale === 'number') {
          setAppScale(importedData.preferences.appScale);
        }
        if (typeof importedData.preferences.showSpendingGoal === 'boolean') {
          setShowSpendingGoal(importedData.preferences.showSpendingGoal);
        }
        if (importedData.preferences.spendingGoal && typeof importedData.preferences.spendingGoal === 'object') {
          setSpendingGoal(Object.assign({}, DEFAULT_SPENDING_GOAL, importedData.preferences.spendingGoal));
        }
      }

      showToast('Perfil restaurado con éxito', 'success');
    },
    [
      setMethods,
      setCategories,
      setResponsibles,
      setIncomeSources,
      setIncomes,
      setExpenses,
      setFunds,
      setDarkMode,
      setDecimals,
      setAppScale,
      setShowSpendingGoal,
      setSpendingGoal,
      showToast
    ]
  );

  // --- Borrado completo y restablecimiento de perfil ---
  const handleResetProfile = useCallback(() => {
    try {
      const keysToClear = [
        'hestia_expenses',
        'hestia_incomes',
        'hestia_funds',
        'hestia_categories',
        'hestia_methods',
        'hestia_responsibles',
        'hestia_income_sources',
        'hestia_dark_mode',
        'hestia_decimals',
        'hestia_scale',
        'hestia_show_spending_goal',
        'hestia_spending_goal'
      ];
      keysToClear.forEach((k) => window.localStorage.removeItem(k));
    } catch (e) {
      console.error('Error limpiando localStorage:', e);
    }

    setMethods(DEFAULT_METHODS);
    setCategories(DEFAULT_CATEGORIES);
    setResponsibles(DEFAULT_RESPONSIBLES);
    setIncomeSources(buildDefaultIncomeSources(DEFAULT_METHODS));
    setIncomes([]);
    setExpenses([]);
    setFunds([]);
    setDarkMode(true);
    setDecimals(0);
    setAppScale(16);
    setShowSpendingGoal(true);
    setSpendingGoal({
      amount: 0,
      period: 'mes',
      hours: 24,
      startDate: getTodayLocalISO(),
      endDate: getTodayLocalISO()
    });
    setActiveTab('inicio');
    showToast('Perfil borrado y restablecido de fábrica', 'success');
  }, [
    setMethods,
    setCategories,
    setResponsibles,
    setIncomeSources,
    setIncomes,
    setExpenses,
    setFunds,
    setDarkMode,
    setDecimals,
    setAppScale,
    setShowSpendingGoal,
    setSpendingGoal,
    showToast
  ]);

  const globalTotalCapital = useMemo(
    () => methods.reduce((acc, m) => acc + calculateAccountBalance(m), 0),
    [methods, calculateAccountBalance]
  );

  const sidebarTotalSpent = useMemo(() => {
    const now = new Date();
    return expenses
      .filter((item) => {
        if (sidebarExpenseFilter === 'historico') return true;
        const d = parseLocalDate(item.date);
        if (sidebarExpenseFilter === 'año') return d.getFullYear() === now.getFullYear();
        if (sidebarExpenseFilter === 'mes') {
          return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        }
        if (sidebarExpenseFilter === 'semana') {
          const pastWeek = new Date(now);
          pastWeek.setDate(now.getDate() - 7);
          pastWeek.setHours(0, 0, 0, 0);
          return d >= pastWeek;
        }
        if (sidebarExpenseFilter === 'dia') {
          return d.toDateString() === now.toDateString();
        }
        return true;
      })
      .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
  }, [expenses, sidebarExpenseFilter]);

  const sidebarFilterLabel = useMemo(() => {
    const found = HISTORY_PERIOD_OPTIONS.find((opt) => opt.value === sidebarExpenseFilter);
    return found ? found.label : 'Mes';
  }, [sidebarExpenseFilter]);

  const appStateSnapshot = useMemo(
    () => ({
      methods: methods,
      incomeSources: incomeSources,
      categories: categories,
      responsibles: responsibles,
      incomes: incomes,
      expenses: expenses,
      funds: funds,
      preferences: {
        darkMode: darkMode,
        decimals: decimals,
        appScale: appScale,
        showSpendingGoal: showSpendingGoal,
        spendingGoal: spendingGoal
      }
    }),
    [
      methods,
      incomeSources,
      categories,
      responsibles,
      incomes,
      expenses,
      funds,
      darkMode,
      decimals,
      appScale,
      showSpendingGoal,
      spendingGoal
    ]
  );

  if (isLoading) return React.createElement(LoadingScreen, null);

  const navItems = [
    { id: 'inicio', label: 'Inicio', icon: React.createElement(Home, { size: 20 }) },
    { id: 'historial', label: 'Historial', icon: React.createElement(PieChart, { size: 20 }) },
    { id: 'capital', label: 'Capital', icon: React.createElement(Wallet, { size: 20 }) },
    {
      id: 'configuracion',
      label: 'Configuración',
      shortLabel: 'Config',
      icon: React.createElement(Settings, { size: 20 })
    }
  ];

  return React.createElement(
    'div',
    {
      className: `${
        darkMode ? 'dark' : ''
      } hestia-root min-h-screen w-full bg-gray-100 text-gray-900 dark:bg-gray-950 dark:text-gray-100 font-sans transition-colors duration-300`
    },
    React.createElement(
      'style',
      null,
      `:root { font-size: ${appScale}px; } ${OFFLINE_EXTRA_CSS} ${HESTIA_DESIGN_CSS}`
    ),

    // ========================================================================
    // BARRA LATERAL FIJA (SOLO PANTALLAS ANCHAS: lg:w-64)
    // ========================================================================
    React.createElement(
      'aside',
      {
        className:
          'hestia-sidebar hx-sidebar hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 z-30 select-none'
      },
      React.createElement(
        'div',
        {
          className: 'hx-brand-bar flex items-center justify-center px-6 py-5 bg-[#E32636] text-white shadow-md'
        },
        !logoHeaderError
          ? React.createElement('img', {
              src: 'LogoCabezaPag.png',
              alt: 'HESTIA Logo',
              onError: () => setLogoHeaderError(true),
              className: 'h-8 object-contain'
            })
          : React.createElement(
              'div',
              { className: 'flex items-center gap-3 w-full' },
              React.createElement(
                'div',
                {
                  className:
                    'w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center font-black text-xl tracking-tighter shadow-inner'
                },
                'H'
              ),
              React.createElement(
                'h1',
                { className: 'text-lg font-black tracking-widest leading-none' },
                'HESTIA'
              )
            )
      ),

      React.createElement(
        'nav',
        { className: 'flex-1 px-3 py-6 space-y-1.5 overflow-y-auto' },
        navItems.map((item) => {
          const isActive = activeTab === item.id;
          return React.createElement(
            'button',
            {
              key: item.id,
              onClick: () => setActiveTab(item.id),
              'aria-current': isActive ? 'page' : undefined,
              className: `hx-nav-item ${isActive ? 'is-active' : ''}`
            },
            React.createElement('span', { className: 'hx-nav-icon' }, item.icon),
            React.createElement('span', null, item.label)
          );
        })
      ),

      React.createElement(
        'div',
        { className: 'hx-ember-card' },
        React.createElement(Banknote, { className: 'hx-mark', size: 88 }),
        React.createElement('p', { className: 'hx-ember-label' }, 'Capital Total'),
        React.createElement(
          'p',
          { className: `hx-ember-value ${globalTotalCapital >= 0 ? 'is-pos' : 'is-neg'}` },
          formatMoney(globalTotalCapital)
        ),
        React.createElement(
          'div',
          {
            style: {
              marginTop: '0.75rem',
              paddingTop: '0.65rem',
              borderTop: '1px solid rgba(255, 255, 255, 0.1)'
            }
          },
          React.createElement(
            'div',
            { className: 'flex items-center justify-between gap-2' },
            React.createElement('p', { className: 'hx-ember-label' }, 'Total Gastado'),
            React.createElement(
              'div',
              {
                className: 'hx-glass-select',
                style: { padding: '0.2rem 0.55rem', borderRadius: '0.6rem', gap: '0.25rem' }
              },
              React.createElement(
                'span',
                { className: 'hx-glass-value', style: { fontSize: '0.6875rem' } },
                sidebarFilterLabel
              ),
              React.createElement(ChevronDown, { size: 12, className: 'hx-caret' }),
              React.createElement(
                'select',
                {
                  value: sidebarExpenseFilter,
                  onChange: (e) => setSidebarExpenseFilter(e.target.value),
                  'aria-label': 'Filtrar total gastado en barra lateral',
                  className: 'hx-select-pill-native'
                },
                HISTORY_PERIOD_OPTIONS.map((opt) =>
                  React.createElement('option', { key: opt.value, value: opt.value }, opt.label)
                )
              )
            )
          ),
          React.createElement(
            'p',
            { className: 'hx-ember-value is-neg', style: { marginTop: '0.2rem' } },
            `-${formatMoney(sidebarTotalSpent)}`
          )
        ),
        React.createElement('div', { className: 'hx-ember-foot' }, `v${APP_VERSION}`)
      )
    ),

    // ========================================================================
    // CONTENEDOR PRINCIPAL DERECHO
    // ========================================================================
    React.createElement(
      'div',
      { className: 'hestia-main-shell flex-1 flex flex-col min-h-screen lg:pl-64' },

      React.createElement(
        'header',
        {
          className:
            'hestia-mobile-header hx-brand-bar lg:hidden flex justify-between items-center p-4 bg-[#E32636] text-white shadow-md sticky top-0 z-20'
        },
        React.createElement('div', { className: 'w-9' }),
        React.createElement(
          'div',
          { className: 'flex-1 flex justify-center items-center' },
          !logoHeaderError
            ? React.createElement('img', {
                src: 'LogoCabezaPag.png',
                alt: 'HESTIA Logo',
                onError: () => setLogoHeaderError(true),
                className: 'h-8 object-contain'
              })
            : React.createElement('h1', { className: 'text-xl font-black tracking-widest' }, 'HESTIA')
        ),
        React.createElement('div', { className: 'w-9' })
      ),

      React.createElement(
        'main',
        { className: 'flex-1 overflow-y-auto pb-24 lg:pb-10 p-4 md:p-6 lg:p-8' },
        React.createElement(
          'div',
          { className: 'max-w-7xl mx-auto w-full' },
          activeTab === 'inicio' &&
            React.createElement(TabInicio, {
              incomes: incomes,
              expenses: expenses,
              formatMoney: formatMoney,
              onEditIncome: openIncomeModal,
              onDeleteIncome: handleDeleteIncome,
              onAddNewIncome: () => openIncomeModal(null),
              onEditExpense: openExpenseModal,
              onDeleteExpense: handleDeleteExpense,
              onAddNewExpense: () => openExpenseModal(null),
              showSpendingGoal: showSpendingGoal,
              spendingGoal: spendingGoal,
              setSpendingGoal: setSpendingGoal,
              showToast: showToast
            }),

          activeTab === 'historial' &&
            React.createElement(TabHistorial, {
              incomes: incomes,
              expenses: expenses,
              funds: funds,
              incomeSources: incomeSources,
              categories: categories,
              methods: methods,
              responsibles: responsibles,
              formatMoney: formatMoney,
              onEditIncome: openIncomeModal,
              onDeleteIncome: handleDeleteIncome,
              onEditExpense: openExpenseModal,
              onDeleteExpense: handleDeleteExpense
            }),

          activeTab === 'capital' &&
            React.createElement(TabCapital, {
              methods: methods,
              setMethods: setMethods,
              funds: funds,
              setFunds: setFunds,
              incomes: incomes,
              setIncomes: setIncomes,
              expenses: expenses,
              setExpenses: setExpenses,
              incomeSources: incomeSources,
              setIncomeSources: setIncomeSources,
              calculateAccountBalance: calculateAccountBalance,
              formatMoney: formatMoney,
              onAddIncomeForAccount: (accName) => openIncomeModal(null, accName),
              requestConfirm: requestConfirm,
              showToast: showToast
            }),

          activeTab === 'configuracion' &&
            React.createElement(TabConfiguracion, {
              darkMode: darkMode,
              setDarkMode: setDarkMode,
              decimals: decimals,
              setDecimals: setDecimals,
              appScale: appScale,
              setAppScale: setAppScale,
              showSpendingGoal: showSpendingGoal,
              setShowSpendingGoal: setShowSpendingGoal,
              setShowAbout: setShowAbout,
              appState: appStateSnapshot,
              onImportProfile: handleImportProfileData,
              onResetProfile: handleResetProfile,
              requestConfirm: requestConfirm,
              showToast: showToast
            })
        )
      ),

      React.createElement(
        'nav',
        {
          className:
            'hestia-mobile-nav hx-mobile-nav lg:hidden fixed bottom-0 inset-x-0 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 flex justify-around items-center p-2 z-20 pb-safe'
        },
        navItems.map((item) =>
          React.createElement(NavItem, {
            key: item.id,
            icon: item.icon,
            label: item.shortLabel || item.label,
            isActive: activeTab === item.id,
            onClick: () => setActiveTab(item.id)
          })
        )
      )
    ),

    // ========================================================================
    // MODALES GLOBALES
    // ========================================================================
    showAbout &&
      React.createElement(
        Modal,
        { title: 'Información', onClose: () => setShowAbout(false) },
        React.createElement(
          'div',
          { className: 'flex flex-col items-center text-center space-y-4' },
          !logoInfoError
            ? React.createElement('img', {
                src: 'logoinfo.png',
                alt: 'Hestia Logo',
                onError: () => setLogoInfoError(true),
                className: 'w-20 h-20 object-contain drop-shadow-lg'
              })
            : React.createElement(
                'div',
                {
                  className:
                    'w-16 h-16 rounded-2xl bg-[#E32636] text-white flex items-center justify-center font-black text-3xl shadow-lg'
                },
                'H'
              ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'h2',
              { className: 'text-2xl font-black text-gray-800 dark:text-white' },
              'Hestia'
            ),
            React.createElement(
              'p',
              { className: 'text-sm text-gray-500 dark:text-gray-400' },
              'Gestión Económica Personal'
            )
          ),
          React.createElement(
            'div',
            {
              className:
                'w-full border-t border-gray-100 dark:border-gray-800 py-4 mt-2 text-sm'
            },
            React.createElement(
              'p',
              { className: 'text-gray-700 dark:text-gray-300' },
              React.createElement('strong', null, 'Versión: '),
              APP_VERSION
            ),
            React.createElement(
              'p',
              { className: 'mt-2 text-gray-700 dark:text-gray-300' },
              React.createElement('strong', null, 'Desarrolladores:'),
              React.createElement('br', null),
              DEVELOPERS
            )
          )
        )
      ),

    isExpenseModalOpen &&
      React.createElement(ExpenseFormModal, {
        expense: expenseToEdit,
        onSave: handleSaveExpense,
        onClose: closeExpenseModal,
        categories: categories,
        methods: methods,
        responsibles: responsibles,
        setCategories: setCategories,
        setMethods: setMethods,
        setResponsibles: setResponsibles,
        requestConfirm: requestConfirm
      }),

    isIncomeModalOpen &&
      React.createElement(IncomeFormModal, {
        income: incomeToEdit,
        defaultMethod: incomeDefaultMethod,
        onSave: handleSaveIncome,
        onClose: closeIncomeModal,
        incomeSources: incomeSources,
        setIncomeSources: setIncomeSources,
        methods: methods,
        setMethods: setMethods,
        responsibles: responsibles,
        setResponsibles: setResponsibles,
        requestConfirm: requestConfirm
      }),

    confirmDialog &&
      React.createElement(ConfirmModal, {
        title: confirmDialog.title,
        message: confirmDialog.message,
        confirmLabel: confirmDialog.confirmLabel,
        danger: confirmDialog.danger,
        onCancel: () => setConfirmDialog(null),
        onConfirm: () => {
          const fn = confirmDialog.onConfirm;
          setConfirmDialog(null);
          if (fn) fn();
        }
      }),

    // Notificación Toast flotante
    toast &&
      React.createElement(
        'div',
        { className: 'fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-[80]' },
        React.createElement(
          'div',
          {
            role: toast.type === 'error' ? 'alert' : 'status',
            className: `hx-toast ${
              toast.type === 'error' ? 'is-error' : toast.type === 'info' ? 'is-info' : 'is-ok'
            }`
          },
          toast.type === 'error'
            ? React.createElement(AlertTriangle, { size: 18, className: 'text-white' })
            : toast.type === 'info'
            ? React.createElement(Info, { size: 18, className: 'text-blue-400' })
            : React.createElement(Check, { size: 18, className: 'text-green-400' }),
          React.createElement('span', null, toast.message)
        )
      )
  );
}

// ============================================================================
// PANTALLA DE CARGA INICIAL
// ============================================================================
function LoadingScreen() {
  const [logoError, setLogoError] = useState(false);
  return React.createElement(
    'div',
    {
      className:
        'hx-loading min-h-screen bg-[#E32636] flex flex-col items-center justify-center text-white w-full'
    },
    React.createElement(
      'div',
      { className: 'hx-loading-logo' },
      React.createElement('span', { className: 'hx-ring' }),
      React.createElement('span', { className: 'hx-ring is-2' }),
      React.createElement(
        'div',
        {
          style: { width: '3.5rem', height: '3.5rem' },
          className:
            'w-14 h-14 bg-white rounded-2xl flex items-center justify-center shadow-xl animate-pulse overflow-hidden p-1.5'
        },
        !logoError
          ? React.createElement('img', {
              src: 'logocarga.png',
              alt: 'Logo Carga',
              onError: () => setLogoError(true),
              className: 'w-full h-full object-contain'
            })
          : React.createElement('span', { className: 'text-[#E32636] text-3xl font-black' }, 'H')
      )
    ),
    React.createElement('h1', { className: 'text-2xl font-black tracking-widest mb-6' }, 'HESTIA'),
    React.createElement(
      'div',
      { className: 'w-40 h-1.5 bg-red-400/50 rounded-full overflow-hidden' },
      React.createElement('div', { className: 'h-full bg-white animate-loading' })
    ),
    React.createElement(
      'style',
      null,
      '@keyframes loading { 0% { width: 0%; } 100% { width: 100%; } } .animate-loading { animation: loading 0.9s ease-in-out forwards; } ' +
        '.hx-loading { position: relative; overflow: hidden; } ' +
        '.hx-loading::before { content: ""; position: absolute; inset: -20%; background: radial-gradient(55% 45% at 50% 40%, rgba(255,255,255,0.10), transparent 68%); animation: hx-breathe 2.4s ease-in-out infinite; pointer-events: none; } ' +
        '.hx-loading::after { content: ""; position: absolute; inset: 0; background: radial-gradient(120% 80% at 50% 110%, rgba(110,8,20,0.28), transparent 60%); pointer-events: none; } ' +
        '.hx-loading > * { position: relative; z-index: 1; } ' +
        '.hx-loading-logo { position: relative; display: grid; place-items: center; margin-bottom: 1rem; } ' +
        '.hx-ring { position: absolute; inset: 0; border-radius: 1rem; border: 2px solid rgba(255,255,255,0.55); animation: hx-ring 2.1s cubic-bezier(0.2,0.6,0.3,1) infinite; pointer-events: none; } ' +
        '.hx-ring.is-2 { animation-delay: 0.8s; } ' +
        '@keyframes hx-ring { 0% { transform: scale(1); opacity: 0.75; } 100% { transform: scale(2.1); opacity: 0; } } ' +
        '@keyframes hx-breathe { 0%, 100% { opacity: 0.65; transform: scale(1); } 50% { opacity: 1; transform: scale(1.08); } } ' +
        '@media (prefers-reduced-motion: reduce) { .hx-loading::before, .hx-ring { animation: none; } }'
    )
  );
}

function NavItem({ icon, label, isActive, onClick }) {
  return React.createElement(
    'button',
    {
      onClick: onClick,
      'aria-current': isActive ? 'page' : undefined,
      className: `hx-tab ${isActive ? 'is-active' : ''}`
    },
    React.createElement('span', { className: 'hx-tab-icon' }, icon),
    React.createElement('span', null, label)
  );
}

// ============================================================================
// MÓDULO 2: VISTA INICIO (FILTRO COMPACTO, META DE GASTO Y PANELES VISTOSOS)
// ============================================================================
function TxRow({ item, kind, group, prefix, formatMoney, onEdit, onDelete, inset }) {
  const isIncome = kind === 'income';
  const tone = isIncome ? 'is-income' : 'is-expense';
  const initial = (String(group || item.description || '?').trim().charAt(0) || '?').toUpperCase();
  const editLabel = isIncome ? 'Editar ingreso' : 'Editar gasto';
  const deleteLabel = isIncome ? 'Eliminar ingreso' : 'Eliminar gasto';

  return React.createElement(
    'div',
    { className: `hx-row hx-rise${inset ? ' is-inset' : ''}` },
    React.createElement('div', { className: `hx-avatar ${tone}`, 'aria-hidden': 'true' }, initial),
    React.createElement(
      'div',
      { className: 'hx-row-main' },
      React.createElement('p', { className: 'hx-row-title', title: item.description }, item.description),
      React.createElement(
        'p',
        { className: 'hx-row-meta' },
        `${item.date} • `,
        React.createElement('span', { className: tone }, `${prefix || ''}${group}`),
        ` • ${item.method}`
      )
    ),
    React.createElement(
      'div',
      { className: 'hx-row-end' },
      React.createElement(
        'span',
        { className: `hx-amount ${tone}` },
        `${isIncome ? '+' : '-'}${formatMoney(item.amount)}`
      ),
      React.createElement(
        'div',
        { className: 'hx-row-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => onEdit(item),
            title: editLabel,
            'aria-label': editLabel,
            className: 'hx-icon-btn'
          },
          React.createElement(Edit2, { size: 14 })
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => onDelete(item.id),
            title: deleteLabel,
            'aria-label': deleteLabel,
            className: 'hx-icon-btn is-danger'
          },
          React.createElement(Trash2, { size: 14 })
        )
      )
    )
  );
}

function filterAndSortDashboardList(items, filterMode) {
  let list = [...items];
  if (filterMode === '7days') {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    sevenDaysAgo.setHours(0, 0, 0, 0);
    list = list
      .filter((item) => parseLocalDate(item.date) >= sevenDaysAgo)
      .sort((a, b) => parseLocalDate(b.date) - parseLocalDate(a.date));
  } else if (filterMode === 'added') {
    list.sort((a, b) => {
      const tA = a.createdAt ? new Date(a.createdAt).getTime() : a.timestamp || 0;
      const tB = b.createdAt ? new Date(b.createdAt).getTime() : b.timestamp || 0;
      return tB - tA;
    });
  } else if (filterMode === 'edited') {
    list.sort((a, b) => {
      const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : a.lastModified || a.timestamp || 0;
      const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : b.lastModified || b.timestamp || 0;
      return tB - tA;
    });
  }
  return list.slice(0, 15);
}

const DASHBOARD_FILTER_OPTIONS = [
  { value: '7days', label: 'Reciente (7 días)' },
  { value: 'added', label: 'Últimos agregados' },
  { value: 'edited', label: 'Últimos editados' }
];

const GOAL_PERIOD_OPTIONS = [
  { value: 'horas', label: 'Horas' },
  { value: 'dia', label: 'Día' },
  { value: 'semana', label: 'Semana' },
  { value: 'mes', label: 'Mes' },
  { value: 'año', label: 'Año' },
  { value: 'rango', label: 'Rango de fechas' }
];

function computeGoalSpent(expenses, goal) {
  if (!Array.isArray(expenses) || !goal) return 0;
  const now = new Date();
  const period = goal.period || 'mes';

  const matching = expenses.filter((ex) => {
    if (period === 'horas') {
      const hrs = Math.max(1, Number(goal.hours) || 24);
      const cutoff = Date.now() - hrs * 3600 * 1000;
      const itemTs = ex.createdAt
        ? new Date(ex.createdAt).getTime()
        : ex.timestamp || parseLocalDate(ex.date).getTime();
      return itemTs >= cutoff && itemTs <= Date.now();
    }

    const d = parseLocalDate(ex.date);
    if (period === 'dia') {
      return d.toDateString() === now.toDateString();
    }
    if (period === 'semana') {
      const pastWeek = new Date(now);
      pastWeek.setDate(now.getDate() - 7);
      pastWeek.setHours(0, 0, 0, 0);
      return d >= pastWeek;
    }
    if (period === 'mes') {
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    }
    if (period === 'año') {
      return d.getFullYear() === now.getFullYear();
    }
    if (period === 'rango') {
      let ok = true;
      if (goal.startDate) {
        const startD = parseLocalDate(goal.startDate);
        startD.setHours(0, 0, 0, 0);
        if (d < startD) ok = false;
      }
      if (goal.endDate) {
        const endD = parseLocalDate(goal.endDate);
        endD.setHours(23, 59, 59, 999);
        if (d > endD) ok = false;
      }
      return ok;
    }
    return true;
  });

  return matching.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
}

function getGoalPeriodLabel(goal) {
  if (!goal) return 'Meta de Gasto';
  switch (goal.period) {
    case 'horas': {
      const h = Math.max(1, Number(goal.hours) || 24);
      return `Últimas ${h} ${h === 1 ? 'hora' : 'horas'}`;
    }
    case 'dia':
      return 'Hoy (Día)';
    case 'semana':
      return 'Semana (7 días)';
    case 'mes':
      return 'Mes actual';
    case 'año':
      return 'Año actual';
    case 'rango':
      if (goal.startDate && goal.endDate) return `${goal.startDate} a ${goal.endDate}`;
      if (goal.startDate) return `Desde ${goal.startDate}`;
      if (goal.endDate) return `Hasta ${goal.endDate}`;
      return 'Rango de fechas';
    default:
      return 'Mes actual';
  }
}

function TabInicio({
  incomes,
  expenses,
  formatMoney,
  onEditIncome,
  onDeleteIncome,
  onAddNewIncome,
  onEditExpense,
  onDeleteExpense,
  onAddNewExpense,
  showSpendingGoal,
  spendingGoal,
  setSpendingGoal,
  showToast
}) {
  // Filtro Global (Superior) e Individuales (por columna)
  const [globalFilter, setGlobalFilter] = useState('7days');
  const [incomeFilter, setIncomeFilter] = useState('7days');
  const [expenseFilter, setExpenseFilter] = useState('7days');
  const [showGoalModal, setShowGoalModal] = useState(false);

  const handleGlobalFilterChange = (val) => {
    setGlobalFilter(val);
    setIncomeFilter(val);
    setExpenseFilter(val);
  };

  const handleIncomeFilterChange = (val) => {
    setIncomeFilter(val);
    setGlobalFilter(val === expenseFilter ? val : 'custom');
  };

  const handleExpenseFilterChange = (val) => {
    setExpenseFilter(val);
    setGlobalFilter(val === incomeFilter ? val : 'custom');
  };

  const globalFilterOptions = useMemo(() => {
    if (globalFilter === 'custom') {
      return [
        ...DASHBOARD_FILTER_OPTIONS,
        { value: 'custom', label: 'Personalizado', disabled: true }
      ];
    }
    return DASHBOARD_FILTER_OPTIONS;
  }, [globalFilter]);

  const globalFilterLabel = useMemo(() => {
    const found = globalFilterOptions.find((o) => o.value === globalFilter);
    return found ? found.label : 'Reciente (7 días)';
  }, [globalFilterOptions, globalFilter]);

  const displayedIncomes = useMemo(
    () => filterAndSortDashboardList(incomes, incomeFilter),
    [incomes, incomeFilter]
  );

  const displayedExpenses = useMemo(
    () => filterAndSortDashboardList(expenses, expenseFilter),
    [expenses, expenseFilter]
  );

  const totalDisplayedIncomes = useMemo(
    () => displayedIncomes.reduce((acc, i) => acc + i.amount, 0),
    [displayedIncomes]
  );

  const totalDisplayedExpenses = useMemo(
    () => displayedExpenses.reduce((acc, e) => acc + e.amount, 0),
    [displayedExpenses]
  );

  // Cálculos para la Meta de Gasto
  const goalLimit = Number(spendingGoal && spendingGoal.amount) || 0;
  const goalSpent = useMemo(
    () => computeGoalSpent(expenses, spendingGoal),
    [expenses, spendingGoal]
  );
  const goalRemaining = goalLimit - goalSpent;
  const goalPct = goalLimit > 0 ? Math.min(100, (goalSpent / goalLimit) * 100) : 0;
  const goalRawPct = goalLimit > 0 ? Math.round((goalSpent / goalLimit) * 100) : 0;
  const isOverGoal = goalLimit > 0 && goalSpent > goalLimit;
  const goalBarColor = isOverGoal
    ? '#E32636'
    : goalRawPct >= 75
    ? '#F59E0B'
    : '#16A34A';

  return React.createElement(
    'div',
    { className: 'space-y-5 animate-in fade-in duration-300' },

    // Botón de Filtro a la derecha con texto pequeño debajo del tipo de filtro
    React.createElement(
      'div',
      { className: 'flex justify-end items-center' },
      React.createElement(
        'div',
        { className: 'relative inline-flex flex-col items-end' },
        React.createElement(
          'div',
          {
            className:
              'w-10 h-10 rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-sm flex items-center justify-center text-[#E32636] hover:border-[#E32636] transition-colors cursor-pointer hx-card'
          },
          React.createElement(Filter, { size: 18 })
        ),
        React.createElement(
          'span',
          {
            className:
              'text-[10px] font-bold text-gray-500 dark:text-gray-400 mt-1 text-right leading-none'
          },
          globalFilterLabel
        ),
        React.createElement(
          'select',
          {
            value: globalFilter,
            onChange: (e) => handleGlobalFilterChange(e.target.value),
            'aria-label': 'Filtro global de inicio',
            className: 'hx-select-pill-native'
          },
          globalFilterOptions.map((opt) =>
            React.createElement(
              'option',
              { key: opt.value, value: opt.value, disabled: Boolean(opt.disabled) },
              opt.label
            )
          )
        )
      )
    ),

    // Tarjeta de Meta de Gasto (oculta si el usuario la desactiva desde Configuración)
    showSpendingGoal &&
      React.createElement(
        'section',
        {
          className:
            'bg-white dark:bg-gray-900 rounded-3xl p-4 sm:p-5 border border-gray-200 dark:border-gray-800 hx-goal-card hx-rise'
        },
        goalLimit <= 0
          ? React.createElement(
              'div',
              { className: 'flex flex-wrap items-center justify-between gap-3' },
              React.createElement(
                'div',
                { className: 'flex items-center gap-3' },
                React.createElement(
                  'div',
                  {
                    className:
                      'w-10 h-10 rounded-2xl bg-red-500/10 text-[#E32636] flex items-center justify-center shrink-0'
                  },
                  React.createElement(Target, { size: 20 })
                ),
                React.createElement(
                  'div',
                  null,
                  React.createElement(
                    'h3',
                    { className: 'font-black text-sm text-gray-900 dark:text-white' },
                    'Meta de Gasto'
                  ),
                  React.createElement(
                    'p',
                    { className: 'text-xs text-gray-500 dark:text-gray-400' },
                    'Define cuánto puedes gastar por horas, día, semana, mes, año o rango'
                  )
                )
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => setShowGoalModal(true),
                  className:
                    'bg-[#E32636] hover:bg-red-700 text-white px-4 py-2 rounded-xl font-black text-xs flex items-center gap-1.5 shadow-md active:scale-95 transition'
                },
                React.createElement(Target, { size: 14 }),
                React.createElement('span', null, 'Configurar Meta')
              )
            )
          : React.createElement(
              'div',
              { className: 'space-y-3' },
              React.createElement(
                'div',
                { className: 'flex flex-wrap items-center justify-between gap-3' },
                React.createElement(
                  'div',
                  { className: 'flex items-center gap-3' },
                  React.createElement(
                    'div',
                    {
                      className: `w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                        isOverGoal
                          ? 'bg-red-500/15 text-[#E32636]'
                          : 'bg-green-500/10 text-green-500'
                      }`
                    },
                    React.createElement(Target, { size: 20 })
                  ),
                  React.createElement(
                    'div',
                    null,
                    React.createElement(
                      'div',
                      { className: 'flex items-center gap-2 flex-wrap' },
                      React.createElement(
                        'h3',
                        { className: 'font-black text-sm text-gray-900 dark:text-white' },
                        'Meta de Gasto'
                      ),
                      React.createElement(
                        'span',
                        {
                          className:
                            'text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'
                        },
                        getGoalPeriodLabel(spendingGoal)
                      )
                    ),
                    React.createElement(
                      'p',
                      { className: 'text-xs text-gray-500 dark:text-gray-400 mt-0.5' },
                      isOverGoal
                        ? `Excedido por ${formatMoney(Math.abs(goalRemaining))}`
                        : `Disponible para gastar: ${formatMoney(goalRemaining)}`
                    )
                  )
                ),

                React.createElement(
                  'div',
                  { className: 'flex items-center gap-2 ml-auto' },
                  React.createElement(
                    'span',
                    {
                      className: `text-xs font-black px-2.5 py-1 rounded-xl ${
                        isOverGoal
                          ? 'bg-red-500/15 text-[#E32636]'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100'
                      }`
                    },
                    `${goalRawPct}%`
                  ),
                  React.createElement(
                    'button',
                    {
                      type: 'button',
                      onClick: () => setShowGoalModal(true),
                      title: 'Editar meta de gasto',
                      className:
                        'p-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 transition'
                    },
                    React.createElement(Edit2, { size: 15 })
                  )
                )
              ),

              React.createElement(
                'div',
                { className: 'hx-goal-track' },
                React.createElement('div', {
                  className: 'hx-goal-fill',
                  style: { width: `${goalPct}%`, backgroundColor: goalBarColor }
                })
              ),

              React.createElement(
                'div',
                { className: 'flex items-center justify-between text-xs font-bold' },
                React.createElement(
                  'span',
                  { className: isOverGoal ? 'text-[#E32636]' : 'text-gray-600 dark:text-gray-300' },
                  `Gastado: ${formatMoney(goalSpent)}`
                ),
                React.createElement(
                  'span',
                  { className: 'text-gray-900 dark:text-white' },
                  `Límite: ${formatMoney(goalLimit)}`
                )
              )
            )
      ),

    // Distribución Dual Vistosa para Ingresos y Gastos
    React.createElement(
      'div',
      { className: 'grid grid-cols-1 lg:grid-cols-2 gap-6 items-start' },

      // ======================================================================
      // COLUMNA IZQUIERDA: INGRESOS (DISEÑO VISTOSO)
      // ======================================================================
      React.createElement(
        'section',
        {
          className:
            'bg-white dark:bg-gray-900 rounded-3xl p-4 sm:p-5 border flex flex-col hx-card hx-panel-income'
        },
        React.createElement(
          'div',
          {
            className:
              'flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-gray-100 dark:border-gray-800 relative'
          },
          React.createElement(
            'div',
            { className: 'flex items-center gap-3' },
            React.createElement(
              'div',
              {
                className:
                  'w-12 h-12 rounded-2xl bg-green-600 text-white flex items-center justify-center shadow-md shrink-0'
              },
              React.createElement(ArrowDownLeft, { size: 24 })
            ),
            React.createElement(
              'div',
              null,
              React.createElement(
                'div',
                { className: 'flex items-center gap-2' },
                React.createElement(
                  'h3',
                  { className: 'font-black text-lg text-gray-900 dark:text-white leading-tight' },
                  'Ingresos'
                ),
                React.createElement(
                  'span',
                  {
                    className:
                      'text-[10px] font-black px-2 py-0.5 rounded-full bg-green-500/10 text-green-500'
                  },
                  displayedIncomes.length
                )
              ),
              React.createElement(
                'span',
                { className: 'text-xl sm:text-2xl font-black text-green-500 tracking-tight block' },
                `+${formatMoney(totalDisplayedIncomes)}`
              )
            )
          ),

          React.createElement(
            'div',
            { className: 'flex flex-wrap items-center gap-2.5 ml-auto' },
            React.createElement(FullSelectPill, {
              value: incomeFilter,
              onChange: handleIncomeFilterChange,
              options: DASHBOARD_FILTER_OPTIONS,
              ariaLabel: 'Filtrar ingresos',
              tone: 'income'
            }),

            React.createElement(
              'button',
              {
                onClick: onAddNewIncome,
                className:
                  'bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 rounded-xl font-black text-xs flex items-center gap-1.5 shadow-md active:scale-95 transition-all'
              },
              React.createElement(Plus, { size: 16 }),
              React.createElement('span', null, 'Agregar Ingreso')
            )
          )
        ),

        displayedIncomes.length === 0
          ? React.createElement(
              'div',
              { className: 'hx-empty-compact', role: 'status' },
              React.createElement('span', { className: 'hx-empty-dot is-income', 'aria-hidden': 'true' }),
              React.createElement('span', null, 'sin ingresos para este filtro')
            )
          : React.createElement(
              'div',
              { className: 'flex flex-col gap-3 hx-stagger' },
              displayedIncomes.map((inc) =>
                React.createElement(TxRow, {
                  key: inc.id,
                  item: inc,
                  kind: 'income',
                  group: inc.source,
                  prefix: 'Fuente: ',
                  formatMoney: formatMoney,
                  onEdit: onEditIncome,
                  onDelete: onDeleteIncome
                })
              )
            )
      ),

      // ======================================================================
      // COLUMNA DERECHA: GASTOS (DISEÑO VISTOSO)
      // ======================================================================
      React.createElement(
        'section',
        {
          className:
            'bg-white dark:bg-gray-900 rounded-3xl p-4 sm:p-5 border flex flex-col hx-card hx-panel-expense'
        },
        React.createElement(
          'div',
          {
            className:
              'flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-gray-100 dark:border-gray-800 relative'
          },
          React.createElement(
            'div',
            { className: 'flex items-center gap-3' },
            React.createElement(
              'div',
              {
                className:
                  'w-12 h-12 rounded-2xl bg-[#E32636] text-white flex items-center justify-center shadow-md shrink-0'
              },
              React.createElement(ArrowUpRight, { size: 24 })
            ),
            React.createElement(
              'div',
              null,
              React.createElement(
                'div',
                { className: 'flex items-center gap-2' },
                React.createElement(
                  'h3',
                  { className: 'font-black text-lg text-gray-900 dark:text-white leading-tight' },
                  'Gastos'
                ),
                React.createElement(
                  'span',
                  {
                    className:
                      'text-[10px] font-black px-2 py-0.5 rounded-full bg-red-500/10 text-[#E32636]'
                  },
                  displayedExpenses.length
                )
              ),
              React.createElement(
                'span',
                { className: 'text-xl sm:text-2xl font-black text-[#E32636] tracking-tight block' },
                `-${formatMoney(totalDisplayedExpenses)}`
              )
            )
          ),

          React.createElement(
            'div',
            { className: 'flex flex-wrap items-center gap-2.5 ml-auto' },
            React.createElement(FullSelectPill, {
              value: expenseFilter,
              onChange: handleExpenseFilterChange,
              options: DASHBOARD_FILTER_OPTIONS,
              ariaLabel: 'Filtrar gastos',
              tone: 'expense'
            }),

            React.createElement(
              'button',
              {
                onClick: onAddNewExpense,
                className:
                  'bg-[#E32636] hover:bg-red-700 text-white px-4 py-2.5 rounded-xl font-black text-xs flex items-center gap-1.5 shadow-md active:scale-95 transition-all'
              },
              React.createElement(Plus, { size: 16 }),
              React.createElement('span', null, 'Agregar Gasto')
            )
          )
        ),

        displayedExpenses.length === 0
          ? React.createElement(
              'div',
              { className: 'hx-empty-compact', role: 'status' },
              React.createElement('span', { className: 'hx-empty-dot is-expense', 'aria-hidden': 'true' }),
              React.createElement('span', null, 'sin gastos para este filtro')
            )
          : React.createElement(
              'div',
              { className: 'flex flex-col gap-3 hx-stagger' },
              displayedExpenses.map((ex) =>
                React.createElement(TxRow, {
                  key: ex.id,
                  item: ex,
                  kind: 'expense',
                  group: ex.category,
                  prefix: 'Uso: ',
                  formatMoney: formatMoney,
                  onEdit: onEditExpense,
                  onDelete: onDeleteExpense
                })
              )
            )
      )
    ),

    // Modal para configurar la Meta de Gasto
    showGoalModal &&
      React.createElement(SpendingGoalModal, {
        goal: spendingGoal,
        onSave: (newGoal) => {
          setSpendingGoal(newGoal);
          setShowGoalModal(false);
          if (showToast) showToast('Meta de gasto actualizada', 'success');
        },
        onClose: () => setShowGoalModal(false)
      })
  );
}

function SpendingGoalModal({ goal, onSave, onClose }) {
  const [amount, setAmount] = useState(
    goal && goal.amount > 0 ? String(goal.amount) : ''
  );
  const [period, setPeriod] = useState((goal && goal.period) || 'mes');
  const [hours, setHours] = useState(
    goal && goal.hours ? String(goal.hours) : '24'
  );
  const [startDate, setStartDate] = useState(
    (goal && goal.startDate) || getTodayLocalISO()
  );
  const [endDate, setEndDate] = useState(
    (goal && goal.endDate) || getTodayLocalISO()
  );

  const handleSubmit = (e) => {
    e.preventDefault();
    const parsedAmount = parseFloat(amount);
    onSave({
      amount: !isNaN(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0,
      period: period,
      hours: Math.max(1, parseInt(hours, 10) || 24),
      startDate: startDate || getTodayLocalISO(),
      endDate: endDate || getTodayLocalISO()
    });
  };

  return React.createElement(
    Modal,
    { title: 'Meta de Gasto', onClose: onClose },
    React.createElement(
      'form',
      { onSubmit: handleSubmit, className: 'space-y-4' },
      React.createElement(
        'div',
        null,
        React.createElement(
          'label',
          { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
          'Límite máximo a gastar'
        ),
        React.createElement(
          'div',
          { className: 'relative' },
          React.createElement(
            'span',
            {
              style: { left: '0.95rem' },
              className: 'absolute top-1/2 -translate-y-1/2 text-gray-400 font-bold pointer-events-none'
            },
            '$'
          ),
          React.createElement('input', {
            type: 'text',
            inputMode: 'decimal',
            value: formatAmountWithSeparators(amount),
            onChange: (e) => setAmount(sanitizeAmountInput(e.target.value)),
            placeholder: '0.00',
            style: { padding: '0.875rem 1rem 0.875rem 2.25rem' },
            className:
              'w-full bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-black text-xl dark:text-white border-2 border-transparent focus:border-[#E32636]',
            autoFocus: true
          })
        )
      ),

      React.createElement(
        'div',
        null,
        React.createElement(
          'label',
          { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
          'Período de la meta'
        ),
        React.createElement(
          'select',
          {
            value: period,
            onChange: (e) => setPeriod(e.target.value),
            style: { padding: '0.875rem 1rem' },
            className:
              'w-full bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold text-sm dark:text-white border-2 border-transparent focus:border-[#E32636]'
          },
          GOAL_PERIOD_OPTIONS.map((opt) =>
            React.createElement('option', { key: opt.value, value: opt.value }, opt.label)
          )
        )
      ),

      period === 'horas' &&
        React.createElement(
          'div',
          null,
          React.createElement(
            'label',
            { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
            'Cantidad de horas'
          ),
          React.createElement('input', {
            type: 'number',
            min: '1',
            step: '1',
            value: hours,
            onChange: (e) => setHours(e.target.value),
            style: { padding: '0.875rem 1rem' },
            className:
              'w-full bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold text-sm dark:text-white border-2 border-transparent focus:border-[#E32636]',
            required: true
          })
        ),

      period === 'rango' &&
        React.createElement(
          'div',
          { className: 'grid grid-cols-2 gap-3' },
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
              'Desde'
            ),
            React.createElement('input', {
              type: 'date',
              value: startDate,
              onChange: (e) => setStartDate(e.target.value),
              style: { padding: '0.75rem' },
              className:
                'w-full bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold text-xs dark:text-white dark:[color-scheme:dark] border-2 border-transparent focus:border-[#E32636]',
              required: true
            })
          ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
              'Hasta'
            ),
            React.createElement('input', {
              type: 'date',
              value: endDate,
              onChange: (e) => setEndDate(e.target.value),
              style: { padding: '0.75rem' },
              className:
                'w-full bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold text-xs dark:text-white dark:[color-scheme:dark] border-2 border-transparent focus:border-[#E32636]',
              required: true
            })
          )
        ),

      React.createElement(
        'button',
        {
          type: 'submit',
          className:
            'w-full bg-[#E32636] hover:bg-red-700 text-white font-black py-3.5 rounded-2xl transition shadow-lg active:scale-95'
        },
        'GUARDAR META'
      )
    )
  );
}

// ============================================================================
// MÓDULO 3: VISTA HISTORIAL Y ANALÍTICA (CON PANEL DE BALANCE REUBICADO)
// ============================================================================
function filterAnalyticsRecords(
  items,
  timeFilter,
  groupFilter,
  groupField,
  methodFilter,
  respFilter,
  dateRange
) {
  let data = items;
  const now = new Date();

  if (timeFilter !== 'historico') {
    data = data.filter((item) => {
      const d = parseLocalDate(item.date);
      if (timeFilter === 'año') return d.getFullYear() === now.getFullYear();
      if (timeFilter === 'mes')
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      if (timeFilter === 'semana') {
        const pastWeek = new Date(now);
        pastWeek.setDate(now.getDate() - 7);
        pastWeek.setHours(0, 0, 0, 0);
        return d >= pastWeek;
      }
      if (timeFilter === 'dia') return d.toDateString() === now.toDateString();
      return true;
    });
  }

  if (dateRange.start) {
    const startD = parseLocalDate(dateRange.start);
    startD.setHours(0, 0, 0, 0);
    data = data.filter((item) => parseLocalDate(item.date) >= startD);
  }
  if (dateRange.end) {
    const endD = parseLocalDate(dateRange.end);
    endD.setHours(23, 59, 59, 999);
    data = data.filter((item) => parseLocalDate(item.date) <= endD);
  }

  if (groupFilter !== 'Todos') {
    data = data.filter((item) => item[groupField] === groupFilter);
  }
  if (methodFilter !== 'Todos') {
    data = data.filter((item) => item.method === methodFilter);
  }
  if (respFilter !== 'Todos') {
    data = data.filter((item) => item.responsible === respFilter);
  }

  return [...data].sort((a, b) => parseLocalDate(b.date) - parseLocalDate(a.date));
}

const HISTORY_PERIOD_OPTIONS = [
  { value: 'dia', label: 'Día' },
  { value: 'semana', label: 'Semana' },
  { value: 'mes', label: 'Mes' },
  { value: 'año', label: 'Año' },
  { value: 'historico', label: 'Total' }
];

function TabHistorial({
  incomes,
  expenses,
  funds,
  incomeSources,
  categories,
  methods,
  responsibles,
  formatMoney,
  onEditIncome,
  onDeleteIncome,
  onEditExpense,
  onDeleteExpense
}) {
  // Controla si un panel está expandido al 100%: null | 'incomes' | 'expenses'
  const [expandedPanel, setExpandedPanel] = useState(null);

  // Estado de filtros de Ingresos y Gastos elevado para reactividad instantánea en el Panel de Balance
  const [incomeFilters, setIncomeFilters] = useState({
    timeFilter: 'mes',
    groupFilter: 'Todos',
    methodFilter: 'Todos',
    respFilter: 'Todos',
    dateRange: { start: '', end: '' }
  });

  const [expenseFilters, setExpenseFilters] = useState({
    timeFilter: 'mes',
    groupFilter: 'Todos',
    methodFilter: 'Todos',
    respFilter: 'Todos',
    dateRange: { start: '', end: '' }
  });

  const toggleExpand = useCallback((panelKey) => {
    setExpandedPanel((prev) => (prev === panelKey ? null : panelKey));
  }, []);

  // Sincronización de período global desde la cabecera analítica
  const globalPeriodValue =
    incomeFilters.timeFilter === expenseFilters.timeFilter ? incomeFilters.timeFilter : 'custom';

  const globalPeriodOptions = useMemo(() => {
    if (globalPeriodValue === 'custom') {
      return [
        ...HISTORY_PERIOD_OPTIONS,
        { value: 'custom', label: 'Personalizado', disabled: true }
      ];
    }
    return HISTORY_PERIOD_OPTIONS;
  }, [globalPeriodValue]);

  const handleGlobalPeriodChange = (newPeriod) => {
    setIncomeFilters((prev) => Object.assign({}, prev, { timeFilter: newPeriod }));
    setExpenseFilters((prev) => Object.assign({}, prev, { timeFilter: newPeriod }));
  };

  const sourceNames = useMemo(() => incomeSources.map((s) => s.name), [incomeSources]);

  const filteredIncomes = useMemo(
    () =>
      filterAnalyticsRecords(
        incomes,
        incomeFilters.timeFilter,
        incomeFilters.groupFilter,
        'source',
        incomeFilters.methodFilter,
        incomeFilters.respFilter,
        incomeFilters.dateRange
      ),
    [incomes, incomeFilters]
  );

  const filteredExpenses = useMemo(
    () =>
      filterAnalyticsRecords(
        expenses,
        expenseFilters.timeFilter,
        expenseFilters.groupFilter,
        'category',
        expenseFilters.methodFilter,
        expenseFilters.respFilter,
        expenseFilters.dateRange
      ),
    [expenses, expenseFilters]
  );

  const totalFilteredIncomes = useMemo(
    () => filteredIncomes.reduce((acc, curr) => acc + curr.amount, 0),
    [filteredIncomes]
  );

  const totalFilteredExpenses = useMemo(
    () => filteredExpenses.reduce((acc, curr) => acc + curr.amount, 0),
    [filteredExpenses]
  );

  // Cálculo reactivo del Balance General según los filtros activos en Historial
  const isUnrestrictedTotal =
    incomeFilters.timeFilter === 'historico' &&
    expenseFilters.timeFilter === 'historico' &&
    incomeFilters.groupFilter === 'Todos' &&
    expenseFilters.groupFilter === 'Todos' &&
    incomeFilters.respFilter === 'Todos' &&
    expenseFilters.respFilter === 'Todos' &&
    !incomeFilters.dateRange.start &&
    !incomeFilters.dateRange.end &&
    !expenseFilters.dateRange.start &&
    !expenseFilters.dateRange.end &&
    incomeFilters.methodFilter === expenseFilters.methodFilter;

  const baseFundsForHero = useMemo(() => {
    if (!isUnrestrictedTotal || !Array.isArray(funds)) return 0;
    const selectedMethod = incomeFilters.methodFilter;
    return funds
      .filter((f) => selectedMethod === 'Todos' || f.method === selectedMethod)
      .reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
  }, [isUnrestrictedTotal, funds, incomeFilters.methodFilter]);

  const periodNet = totalFilteredIncomes - totalFilteredExpenses;
  const heroNetCapital = baseFundsForHero + periodNet;
  const flowTotal = totalFilteredIncomes + totalFilteredExpenses;
  const incomePct = flowTotal > 0 ? (totalFilteredIncomes / flowTotal) * 100 : 0;
  const expensePct = flowTotal > 0 ? 100 - incomePct : 0;
  const savingsRate =
    totalFilteredIncomes > 0 ? Math.round((periodNet / totalFilteredIncomes) * 100) : null;
  const netLabel =
    periodNet < 0 ? 'Déficit' : savingsRate !== null ? `Ahorro ${savingsRate}%` : 'Balance Neto';

  const periodDescriptionMap = {
    dia: 'Balance filtrado del día actual',
    semana: 'Balance filtrado de los últimos 7 días',
    mes: 'Balance filtrado del mes en curso',
    año: 'Balance filtrado del año en curso',
    historico: 'Balance histórico acumulado de todas las operaciones',
    custom: 'Balance reactivo según filtros activos por columna'
  };

  return React.createElement(
    'div',
    { className: 'space-y-6 animate-in fade-in duration-300 pb-8' },

    // ========================================================================
    // CABECERA ANALÍTICA: TARJETA DE BALANCE GENERAL REUBICADA DESDE INICIO
    // ========================================================================
    React.createElement(
      'section',
      { className: 'hx-hero hx-rise', 'aria-label': 'Balance general analítico' },
      React.createElement(Banknote, { className: 'hx-mark', size: 192 }),
      React.createElement(
        'div',
        { className: 'hx-hero-top' },
        React.createElement(
          'div',
          null,
          React.createElement('h2', { className: 'hx-hero-title' }, 'Historial y Analítica'),
          React.createElement(
            'p',
            { className: 'hx-hero-sub' },
            periodDescriptionMap[globalPeriodValue] || periodDescriptionMap.custom
          )
        ),

        React.createElement(
          'div',
          { className: 'flex flex-wrap items-center gap-2' },
          expandedPanel &&
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setExpandedPanel(null),
                className:
                  'flex items-center gap-1.5 text-xs font-bold bg-white/15 hover:bg-black/30 text-white px-3 py-2 rounded-xl transition'
              },
              React.createElement(Minimize2, { size: 14 }),
              React.createElement('span', null, 'Vista dividida')
            ),

          React.createElement(FullSelectPill, {
            value: globalPeriodValue,
            onChange: handleGlobalPeriodChange,
            options: globalPeriodOptions,
            ariaLabel: 'Período global de historial',
            prefixLabel: 'Período:',
            leadingIcon: React.createElement(Filter, {
              size: 15,
              style: { color: 'rgba(255,255,255,0.75)' }
            }),
            glassMode: true
          })
        )
      ),

      React.createElement(
        'div',
        { className: 'hx-hero-balance' },
        React.createElement('p', { className: 'hx-eyebrow' }, 'CAPITAL TOTAL'),
        React.createElement(
          'p',
          { className: `hx-hero-amount ${heroNetCapital < 0 ? 'is-neg' : ''}` },
          formatMoney(heroNetCapital)
        )
      ),

      React.createElement(
        'div',
        { className: 'hx-flow' },
        React.createElement(
          'div',
          {
            className: 'hx-flow-bar',
            role: 'img',
            'aria-label': `Ingresos ${Math.round(incomePct)} por ciento, gastos ${Math.round(expensePct)} por ciento`
          },
          React.createElement('div', { className: 'hx-flow-in', style: { width: `${incomePct}%` } }),
          React.createElement('div', { className: 'hx-flow-out', style: { width: `${expensePct}%` } })
        ),
        React.createElement(
          'div',
          { className: 'hx-flow-legend' },
          React.createElement(
            'div',
            null,
            React.createElement(
              'div',
              { className: 'hx-stat-label' },
              React.createElement('span', { className: 'hx-dot is-in' }),
              'Ingresos'
            ),
            React.createElement(
              'div',
              { className: 'hx-stat-value' },
              `+${formatMoney(totalFilteredIncomes)}`
            )
          ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'div',
              { className: 'hx-stat-label' },
              React.createElement('span', { className: 'hx-dot is-out' }),
              'Gastos'
            ),
            React.createElement(
              'div',
              { className: 'hx-stat-value' },
              `-${formatMoney(totalFilteredExpenses)}`
            )
          ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'div',
              { className: 'hx-stat-label' },
              React.createElement('span', { className: 'hx-dot is-net' }),
              netLabel
            ),
            React.createElement(
              'div',
              { className: 'hx-stat-value' },
              `${periodNet >= 0 ? '+' : '-'}${formatMoney(Math.abs(periodNet))}`
            )
          )
        )
      )
    ),

    // ========================================================================
    // COLUMNAS DIVIDIDAS (O EXPANDIDA AL 100%)
    // ========================================================================
    React.createElement(
      'div',
      {
        className: `grid gap-6 ${
          expandedPanel ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
        }`
      },
      // PANEL IZQUIERDO: INGRESOS
      expandedPanel !== 'expenses' &&
        React.createElement(AnalyticsColumnPanel, {
          mode: 'income',
          title: 'Total Ingresado',
          filteredData: filteredIncomes,
          total: totalFilteredIncomes,
          filters: incomeFilters,
          setFilters: setIncomeFilters,
          groupField: 'source',
          groupLabel: 'Fuente',
          groupOptions: sourceNames,
          methods: methods,
          responsibles: responsibles,
          formatMoney: formatMoney,
          onEdit: onEditIncome,
          onDelete: onDeleteIncome,
          isExpanded: expandedPanel === 'incomes',
          onToggleExpand: () => toggleExpand('incomes')
        }),

      // PANEL DERECHO: GASTOS
      expandedPanel !== 'incomes' &&
        React.createElement(AnalyticsColumnPanel, {
          mode: 'expense',
          title: 'Total Gastado',
          filteredData: filteredExpenses,
          total: totalFilteredExpenses,
          filters: expenseFilters,
          setFilters: setExpenseFilters,
          groupField: 'category',
          groupLabel: 'Uso',
          groupOptions: categories,
          methods: methods,
          responsibles: responsibles,
          formatMoney: formatMoney,
          onEdit: onEditExpense,
          onDelete: onDeleteExpense,
          isExpanded: expandedPanel === 'expenses',
          onToggleExpand: () => toggleExpand('expenses')
        })
    )
  );
}

// Columna analítica autónoma para Ingresos o Gastos
function AnalyticsColumnPanel({
  mode,
  title,
  filteredData,
  total,
  filters,
  setFilters,
  groupField,
  groupLabel,
  groupOptions,
  methods,
  responsibles,
  formatMoney,
  onEdit,
  onDelete,
  isExpanded,
  onToggleExpand
}) {
  const isIncome = mode === 'income';
  const [chartType, setChartType] = useState('torta');
  const [showFilters, setShowFilters] = useState(false);

  const { timeFilter, groupFilter, methodFilter, respFilter, dateRange } = filters;

  const updateFilterField = (patch) => {
    setFilters((prev) => Object.assign({}, prev, patch));
  };

  const chartData = useMemo(() => {
    const grouped = {};
    filteredData.forEach((item) => {
      const key = item[groupField] || 'General';
      grouped[key] = (grouped[key] || 0) + item.amount;
    });
    return Object.entries(grouped)
      .map(([label, value]) => ({ label: label, value: value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredData, groupField]);

  const COLORS = isIncome
    ? ['#10B981', '#06B6D4', '#3B82F6', '#8B5CF6', '#14B8A6', '#84CC16', '#F59E0B']
    : ['#E32636', '#F59E0B', '#8B5CF6', '#0EA5E9', '#78716C', '#EC4899', '#F97316'];

  const activeFilterCount =
    (groupFilter !== 'Todos' ? 1 : 0) +
    (methodFilter !== 'Todos' ? 1 : 0) +
    (respFilter !== 'Todos' ? 1 : 0) +
    (dateRange.start ? 1 : 0) +
    (dateRange.end ? 1 : 0);

  const clearFilters = () => {
    updateFilterField({
      groupFilter: 'Todos',
      methodFilter: 'Todos',
      respFilter: 'Todos',
      dateRange: { start: '', end: '' }
    });
  };

  return React.createElement(
    'div',
    {
      className:
        'space-y-4 bg-white dark:bg-gray-900 p-3 sm:p-4 rounded-3xl border border-gray-200 dark:border-gray-800 hx-card'
    },
    // Tarjeta Principal de Total + Botón Expandir/Contraer
    React.createElement(
      'div',
      {
        className: `${
          isIncome ? 'bg-green-600 is-income' : 'bg-[#E32636] is-expense'
        } hx-total-card text-white rounded-3xl p-5 relative overflow-hidden`
      },
      React.createElement(isIncome ? CoinsUp : CoinsDown, { className: 'hx-mark', size: 128 }),
      React.createElement(
        'div',
        { className: 'relative z-10' },
        React.createElement(
          'div',
          { className: 'flex justify-between items-center gap-2 mb-2' },
          React.createElement(
            'h3',
            { className: 'text-white/85 font-black uppercase text-xs tracking-widest' },
            title
          ),
          React.createElement(
            'div',
            { className: 'flex items-center gap-2' },
            React.createElement(FullSelectPill, {
              value: timeFilter,
              onChange: (val) => updateFilterField({ timeFilter: val }),
              options: HISTORY_PERIOD_OPTIONS,
              ariaLabel: `Período de ${isIncome ? 'ingresos' : 'gastos'}`,
              glassMode: true
            }),
            React.createElement(
              'button',
              {
                onClick: onToggleExpand,
                title: isExpanded ? 'Contraer vista' : 'Expandir al 100%',
                className:
                  'p-2 bg-black/20 hover:bg-black/35 rounded-xl text-white transition active:scale-95'
              },
              isExpanded
                ? React.createElement(Minimize2, { size: 16 })
                : React.createElement(Maximize2, { size: 16 })
            )
          )
        ),
        React.createElement(
          'p',
          { className: 'text-3xl sm:text-4xl font-black tracking-tight' },
          formatMoney(total)
        )
      )
    ),

    // Contenedor de Filtros Independientes
    React.createElement(
      'div',
      {
        className:
          'bg-gray-50 dark:bg-gray-800 rounded-2xl p-4 shadow-sm border border-gray-100 dark:border-gray-700'
      },
      React.createElement(
        'button',
        {
          onClick: () => setShowFilters(!showFilters),
          className:
            'flex items-center justify-between w-full text-gray-700 dark:text-white font-bold text-sm'
        },
        React.createElement(
          'div',
          { className: 'flex items-center gap-2' },
          React.createElement(Filter, {
            size: 16,
            className: isIncome ? 'text-green-500' : 'text-[#E32636]'
          }),
          React.createElement('span', null, `Filtros (${isIncome ? 'Ingresos' : 'Gastos'})`),
          activeFilterCount > 0 &&
            React.createElement(
              'span',
              {
                className: `text-[10px] font-black px-2 py-0.5 rounded-full text-white ${
                  isIncome ? 'bg-green-600' : 'bg-[#E32636]'
                }`
              },
              activeFilterCount
            )
        ),
        React.createElement(ChevronDown, {
          size: 18,
          className: `transform transition-transform ${showFilters ? 'rotate-180' : ''}`
        })
      ),

      showFilters &&
        React.createElement(
          'div',
          { className: 'mt-4 space-y-3 pt-4 border-t border-gray-200 dark:border-gray-700' },
          React.createElement(
            'div',
            { className: 'grid grid-cols-2 gap-3' },
            React.createElement(
              'div',
              { className: 'flex flex-col' },
              React.createElement(
                'label',
                { className: 'text-[10px] text-gray-500 uppercase font-bold mb-1 ml-1' },
                'Fecha Desde'
              ),
              React.createElement('input', {
                type: 'date',
                value: dateRange.start,
                onChange: (e) =>
                  updateFilterField({
                    dateRange: { start: e.target.value, end: dateRange.end }
                  }),
                className:
                  'w-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl p-2 text-xs dark:text-white dark:[color-scheme:dark] outline-none'
              })
            ),
            React.createElement(
              'div',
              { className: 'flex flex-col' },
              React.createElement(
                'label',
                { className: 'text-[10px] text-gray-500 uppercase font-bold mb-1 ml-1' },
                'Fecha Hasta'
              ),
              React.createElement('input', {
                type: 'date',
                value: dateRange.end,
                onChange: (e) =>
                  updateFilterField({
                    dateRange: { start: dateRange.start, end: e.target.value }
                  }),
                className:
                  'w-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl p-2 text-xs dark:text-white dark:[color-scheme:dark] outline-none'
              })
            )
          ),

          React.createElement(
            'div',
            { className: `grid gap-2 ${isExpanded ? 'sm:grid-cols-3' : 'grid-cols-1'}` },
            React.createElement(
              'select',
              {
                value: groupFilter,
                onChange: (e) => updateFilterField({ groupFilter: e.target.value }),
                className:
                  'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl p-2.5 text-xs font-semibold dark:text-white outline-none'
              },
              React.createElement(
                'option',
                { value: 'Todos' },
                isIncome ? 'Todas las Fuentes' : 'Todos los Usos'
              ),
              groupOptions.map((opt) =>
                React.createElement('option', { key: opt, value: opt }, opt)
              )
            ),

            React.createElement(
              'select',
              {
                value: methodFilter,
                onChange: (e) => updateFilterField({ methodFilter: e.target.value }),
                className:
                  'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl p-2.5 text-xs font-semibold dark:text-white outline-none'
              },
              React.createElement('option', { value: 'Todos' }, 'Todas las Cuentas'),
              methods.map((m) => React.createElement('option', { key: m, value: m }, m))
            ),

            React.createElement(
              'select',
              {
                value: respFilter,
                onChange: (e) => updateFilterField({ respFilter: e.target.value }),
                className:
                  'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl p-2.5 text-xs font-semibold dark:text-white outline-none'
              },
              React.createElement('option', { value: 'Todos' }, 'Todos los Responsables'),
              responsibles.map((r) => React.createElement('option', { key: r, value: r }, r))
            )
          ),

          activeFilterCount > 0 &&
            React.createElement(
              'button',
              {
                onClick: clearFilters,
                className: 'text-xs font-bold text-gray-400 hover:text-gray-200 underline'
              },
              'Limpiar filtros'
            )
        )
    ),

    // Bloque de Estadísticas / Gráficos Mejorados y Responsivos
    React.createElement(
      'div',
      {
        className:
          'bg-gray-50 dark:bg-gray-800 rounded-3xl p-4 sm:p-5 shadow-sm border border-gray-100 dark:border-gray-700'
      },
      React.createElement(
        'div',
        { className: 'flex flex-wrap justify-between items-center gap-2 mb-4' },
        React.createElement(
          'div',
          null,
          React.createElement(
            'h3',
            { className: 'font-black text-sm text-gray-800 dark:text-white' },
            `Estadísticas por ${groupLabel}`
          ),
          React.createElement(
            'p',
            { className: 'text-[11px] text-gray-400' },
            chartType === 'torta'
              ? 'Distribución porcentual (toca un ítem para inspeccionar)'
              : chartType === 'barras'
              ? `Comparativa detallada por ${groupLabel.toLowerCase()}`
              : 'Evolución acumulada por fecha'
          )
        ),
        React.createElement(
          'div',
          { className: 'flex bg-gray-200 dark:bg-gray-900 rounded-xl p-1' },
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => setChartType('torta'),
              title: 'Gráfico de anillo / distribución',
              className: `p-1.5 rounded-lg transition ${
                chartType === 'torta'
                  ? `bg-white dark:bg-gray-700 shadow ${
                      isIncome ? 'text-green-500' : 'text-[#E32636]'
                    }`
                  : 'text-gray-400'
              }`
            },
            React.createElement(PieChart, { size: 16 })
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => setChartType('barras'),
              title: 'Gráfico de barras comparativas',
              className: `p-1.5 rounded-lg transition ${
                chartType === 'barras'
                  ? `bg-white dark:bg-gray-700 shadow ${
                      isIncome ? 'text-green-500' : 'text-[#E32636]'
                    }`
                  : 'text-gray-400'
              }`
            },
            React.createElement(BarChart2, { size: 16 })
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => setChartType('linea'),
              title: 'Tendencia temporal',
              className: `p-1.5 rounded-lg transition ${
                chartType === 'linea'
                  ? `bg-white dark:bg-gray-700 shadow ${
                      isIncome ? 'text-green-500' : 'text-[#E32636]'
                    }`
                  : 'text-gray-400'
              }`
            },
            React.createElement(TrendingUp, { size: 16 })
          )
        )
      ),

      total === 0
        ? React.createElement(
            'div',
            { className: 'py-8 flex items-center justify-center text-gray-400 text-xs text-center' },
            'Sin datos para visualizar en este período'
          )
        : React.createElement(
            'div',
            { className: 'w-full' },
            chartType === 'torta' &&
              React.createElement(CustomPieChart, {
                data: chartData,
                colors: COLORS,
                total: total,
                formatMoney: formatMoney,
                isExpanded: isExpanded
              }),
            chartType === 'barras' &&
              React.createElement(CustomBarChart, {
                data: chartData,
                colors: COLORS,
                total: total,
                max: Math.max(...chartData.map((d) => d.value)),
                formatMoney: formatMoney,
                isExpanded: isExpanded
              }),
            chartType === 'linea' &&
              React.createElement(CustomLineChart, {
                data: filteredData,
                accentColor: isIncome ? '#10B981' : '#E32636',
                gradientId: `areaGrad-${mode}`,
                formatMoney: formatMoney,
                isExpanded: isExpanded
              })
          )
    ),

    // Listado Filtrado
    React.createElement(
      'div',
      {
        className:
          'bg-gray-50 dark:bg-gray-800 rounded-3xl p-4 sm:p-5 shadow-sm border border-gray-100 dark:border-gray-700'
      },
      React.createElement(
        'h3',
        { className: 'font-black text-sm text-gray-800 dark:text-white mb-4' },
        `Listado (${filteredData.length})`
      ),

      filteredData.length === 0
        ? React.createElement(
            'p',
            { className: 'text-xs text-gray-400 text-center py-4' },
            'No se encontraron registros con los filtros seleccionados.'
          )
        : React.createElement(
            'div',
            { className: `hx-stagger grid gap-2.5 ${isExpanded ? 'md:grid-cols-2' : 'grid-cols-1'}` },
            filteredData.map((item) =>
              React.createElement(TxRow, {
                key: item.id,
                item: item,
                kind: mode,
                group: item[groupField],
                prefix: '',
                formatMoney: formatMoney,
                onEdit: onEdit,
                onDelete: onDelete,
                inset: true
              })
            )
          )
    )
  );
}

// ============================================================================
// MÓDULO 4: VISTA CAPITAL Y FUENTES DE INGRESO
// ============================================================================
function TabCapital({
  methods,
  setMethods,
  funds,
  setFunds,
  incomes,
  setIncomes,
  expenses,
  setExpenses,
  incomeSources,
  setIncomeSources,
  calculateAccountBalance,
  formatMoney,
  onAddIncomeForAccount,
  requestConfirm,
  showToast
}) {
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountInitialBalance, setNewAccountInitialBalance] = useState('');
  const [selectedAccountMenu, setSelectedAccountMenu] = useState(null);
  const [accountNameInput, setAccountNameInput] = useState('');

  const [showSourceModal, setShowSourceModal] = useState(false);
  const [editingSource, setEditingSource] = useState(null);
  const [sourceNameInput, setSourceNameInput] = useState('');
  const [sourceAccountInput, setSourceAccountInput] = useState(methods[0] || '');

  const globalBalance = methods.reduce((acc, method) => acc + calculateAccountBalance(method), 0);

  const handleAddAccount = (e) => {
    e.preventDefault();
    const val = newAccountName.trim();
    if (!val) return;
    if (methods.includes(val)) {
      showToast('Ya existe una cuenta con ese nombre', 'error');
      return;
    }

    setMethods([...methods, val]);
    const initBal = parseFloat(newAccountInitialBalance);
    if (!isNaN(initBal) && initBal !== 0) {
      setFunds([
        ...funds,
        {
          id: Date.now().toString(),
          method: val,
          amount: initBal,
          date: new Date().toISOString(),
          note: 'Saldo inicial'
        }
      ]);
    }
    setNewAccountName('');
    setNewAccountInitialBalance('');
    setShowAddAccount(false);
    showToast(`Cuenta "${val}" creada`, 'success');
  };

  const openAccountMenu = (methodName) => {
    setSelectedAccountMenu(methodName);
    setAccountNameInput(methodName);
  };

  const handleRenameAccount = (e) => {
    e.preventDefault();
    if (!selectedAccountMenu) return;
    const trimmedName = accountNameInput.trim();
    if (!trimmedName) return;
    if (trimmedName === selectedAccountMenu) {
      showToast('El nombre de la cuenta no cambió', 'info');
      return;
    }
    if (methods.includes(trimmedName)) {
      showToast('Ya existe otra cuenta con ese nombre', 'error');
      return;
    }

    const originalName = selectedAccountMenu;
    setMethods((prev) => prev.map((m) => (m === originalName ? trimmedName : m)));
    setFunds((prev) =>
      prev.map((f) =>
        f.method === originalName ? Object.assign({}, f, { method: trimmedName }) : f
      )
    );
    setIncomes((prev) =>
      prev.map((i) =>
        i.method === originalName ? Object.assign({}, i, { method: trimmedName }) : i
      )
    );
    setExpenses((prev) =>
      prev.map((ex) =>
        ex.method === originalName ? Object.assign({}, ex, { method: trimmedName }) : ex
      )
    );
    setIncomeSources((prev) =>
      prev.map((src) =>
        src.defaultAccount === originalName
          ? Object.assign({}, src, { defaultAccount: trimmedName })
          : src
      )
    );
    setSelectedAccountMenu(trimmedName);
    showToast(`Cuenta renombrada a "${trimmedName}"`, 'success');
  };

  const handleDeleteAccount = (methodName) => {
    requestConfirm({
      title: 'Eliminar Cuenta',
      message: `¿Seguro que deseas eliminar la cuenta "${methodName}"? Se mantendrán los registros históricos pero no podrás seleccionarla para nuevas transacciones.`,
      confirmLabel: 'Eliminar Cuenta',
      danger: true,
      onConfirm: () => {
        setMethods(methods.filter((m) => m !== methodName));
        showToast(`Cuenta "${methodName}" eliminada`, 'success');
      }
    });
  };

  const openCreateSourceModal = () => {
    setEditingSource(null);
    setSourceNameInput('');
    setSourceAccountInput(methods[0] || 'Efectivo');
    setShowSourceModal(true);
  };

  const openEditSourceModal = (sourceObj) => {
    setEditingSource(sourceObj);
    setSourceNameInput(sourceObj.name);
    setSourceAccountInput(
      methods.includes(sourceObj.defaultAccount) ? sourceObj.defaultAccount : methods[0] || ''
    );
    setShowSourceModal(true);
  };

  const handleSaveSource = (e) => {
    e.preventDefault();
    const cleanName = sourceNameInput.trim();
    if (!cleanName) return;

    if (editingSource) {
      const oldName = editingSource.name;
      setIncomeSources((prev) =>
        prev.map((s) =>
          s.id === editingSource.id
            ? Object.assign({}, s, { name: cleanName, defaultAccount: sourceAccountInput })
            : s
        )
      );
      if (oldName !== cleanName) {
        setIncomes((prev) =>
          prev.map((inc) =>
            inc.source === oldName ? Object.assign({}, inc, { source: cleanName }) : inc
          )
        );
      }
      showToast(`Fuente "${cleanName}" actualizada`, 'success');
    } else {
      if (incomeSources.some((s) => s.name.toLowerCase() === cleanName.toLowerCase())) {
        showToast('Esa fuente de ingreso ya existe', 'error');
        return;
      }
      setIncomeSources((prev) => [
        ...prev,
        {
          id: `src-${Date.now()}`,
          name: cleanName,
          defaultAccount: sourceAccountInput || methods[0] || 'Efectivo'
        }
      ]);
      showToast(`Fuente "${cleanName}" agregada`, 'success');
    }

    setShowSourceModal(false);
    setEditingSource(null);
  };

  const handleDeleteSource = (sourceObj) => {
    requestConfirm({
      title: 'Eliminar Fuente de Ingreso',
      message: `¿Deseas eliminar la fuente "${sourceObj.name}"? Los ingresos históricos conservarán su etiqueta.`,
      confirmLabel: 'Eliminar',
      danger: true,
      onConfirm: () => {
        setIncomeSources((prev) => prev.filter((s) => s.id !== sourceObj.id));
        showToast(`Fuente "${sourceObj.name}" eliminada`, 'success');
      }
    });
  };

  return React.createElement(
    'div',
    { className: 'space-y-8 animate-in fade-in duration-300' },

    React.createElement(
      'div',
      { className: 'hx-hero is-center hx-rise' },
      React.createElement(Banknote, { className: 'hx-mark', size: 192 }),
      React.createElement('p', { className: 'hx-eyebrow' }, 'Capital Disponible Total'),
      React.createElement(
        'h2',
        { className: `hx-hero-amount ${globalBalance < 0 ? 'is-neg' : ''}` },
        formatMoney(globalBalance)
      )
    ),

    // Gestión de Cuentas
    React.createElement(
      'section',
      { className: 'space-y-4' },
      React.createElement(
        'div',
        { className: 'flex justify-between items-center px-1' },
        React.createElement(
          'div',
          null,
          React.createElement(
            'h3',
            { className: 'font-black text-lg text-gray-900 dark:text-white' },
            'Cuentas de Capital'
          ),
          React.createElement(
            'p',
            { className: 'text-xs text-gray-500 dark:text-gray-400' },
            'Administra tus cuentas y consulta sus saldos disponibles'
          )
        ),
        React.createElement(
          'button',
          {
            onClick: () => setShowAddAccount(true),
            className:
              'bg-[#E32636] hover:bg-red-700 text-white px-4 py-2 flex items-center gap-1.5 rounded-xl font-black text-xs shadow-md active:scale-95 transition'
          },
          React.createElement(Plus, { size: 15 }),
          React.createElement('span', null, 'Nueva Cuenta')
        )
      ),

      React.createElement(
        'div',
        { className: 'hx-stagger grid grid-cols-1 md:grid-cols-2 gap-3.5' },
        methods.map((method) => {
          const balance = calculateAccountBalance(method);
          return React.createElement(
            'div',
            {
              key: method,
              className:
                'flex justify-between items-center p-4 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-700 transition hx-card-hover hx-rise'
            },
            React.createElement(
              'div',
              { className: 'flex items-center gap-3 min-w-0' },
              React.createElement(
                'div',
                {
                  className:
                    'w-10 h-10 rounded-2xl bg-red-500/10 flex items-center justify-center shrink-0'
                },
                React.createElement(Wallet, { size: 18, className: 'text-[#E32636]' })
              ),
              React.createElement(
                'div',
                { className: 'truncate' },
                React.createElement(
                  'span',
                  { className: 'font-bold text-gray-800 dark:text-gray-100 block truncate' },
                  method
                ),
                React.createElement(
                  'span',
                  {
                    className: `text-base font-black ${
                      balance >= 0 ? 'text-green-500' : 'text-[#E32636]'
                    }`
                  },
                  formatMoney(balance)
                )
              )
            ),

            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => openAccountMenu(method),
                title: `Opciones de ${method}`,
                'aria-label': `Opciones de ${method}`,
                className:
                  'p-2 rounded-xl text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white transition shrink-0'
              },
              React.createElement(MoreVertical, { size: 20 })
            )
          );
        })
      )
    ),

    // Módulo Fuentes de Ingreso
    React.createElement(
      'section',
      { className: 'space-y-4 pt-4 border-t border-gray-200 dark:border-gray-800' },
      React.createElement(
        'div',
        { className: 'flex justify-between items-center px-1' },
        React.createElement(
          'div',
          null,
          React.createElement(
            'h3',
            { className: 'font-black text-lg text-gray-900 dark:text-white flex items-center gap-2' },
            React.createElement(Layers, { size: 18, className: 'text-green-500' }),
            React.createElement('span', null, 'Fuentes de Ingreso')
          ),
          React.createElement(
            'p',
            { className: 'text-xs text-gray-500 dark:text-gray-400' },
            'Configura el origen de tus ingresos y su cuenta de destino predeterminada'
          )
        ),
        React.createElement(
          'button',
          {
            onClick: openCreateSourceModal,
            className:
              'bg-green-600 hover:bg-green-700 text-white px-4 py-2 flex items-center gap-1.5 rounded-xl font-black text-xs shadow-md active:scale-95 transition'
          },
          React.createElement(Plus, { size: 15 }),
          React.createElement('span', null, 'Nueva Fuente')
        )
      ),

      React.createElement(
        'div',
        { className: 'grid grid-cols-1 md:grid-cols-2 gap-3.5' },
        incomeSources.map((src) =>
          React.createElement(
            'div',
            {
              key: src.id,
              className:
                'flex justify-between items-center p-4 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 hover:border-green-500/40 transition hx-card'
            },
            React.createElement(
              'div',
              { className: 'flex items-center gap-3 min-w-0' },
              React.createElement(
                'div',
                {
                  className:
                    'w-10 h-10 rounded-2xl bg-green-500/10 flex items-center justify-center shrink-0'
                },
                React.createElement(ArrowDownLeft, { size: 18, className: 'text-green-500' })
              ),
              React.createElement(
                'div',
                { className: 'truncate' },
                React.createElement(
                  'span',
                  { className: 'font-bold text-gray-800 dark:text-gray-100 block truncate' },
                  src.name
                ),
                React.createElement(
                  'span',
                  {
                    className:
                      'inline-flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400 font-semibold mt-0.5'
                  },
                  React.createElement(CreditCard, { size: 12, className: 'text-green-500' }),
                  'Cuenta destino: ',
                  React.createElement(
                    'strong',
                    { className: 'text-gray-700 dark:text-gray-200' },
                    src.defaultAccount
                  )
                )
              )
            ),

            React.createElement(
              'div',
              { className: 'flex items-center gap-2 shrink-0' },
              React.createElement(
                'button',
                {
                  onClick: () => openEditSourceModal(src),
                  className:
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-green-500/15 text-gray-700 dark:text-gray-200 hover:text-green-500 font-bold text-xs transition'
                },
                React.createElement(Edit2, { size: 13 }),
                React.createElement('span', null, 'Editar')
              ),
              React.createElement(
                'button',
                {
                  onClick: () => handleDeleteSource(src),
                  title: 'Eliminar fuente',
                  className:
                    'text-gray-400 hover:text-[#E32636] transition-colors p-2 rounded-xl hover:bg-red-500/10'
                },
                React.createElement(Trash2, { size: 15 })
              )
            )
          )
        )
      )
    ),

    // Modal: Opciones de Cuenta (Tres puntos verticales)
    selectedAccountMenu &&
      React.createElement(
        Modal,
        {
          title: selectedAccountMenu,
          onClose: () => setSelectedAccountMenu(null)
        },
        (() => {
          const accBalance = calculateAccountBalance(selectedAccountMenu);
          return React.createElement(
            'div',
            { className: 'space-y-4' },
            React.createElement(
              'form',
              { onSubmit: handleRenameAccount, className: 'space-y-2' },
              React.createElement(
                'label',
                { className: 'text-[11px] font-bold uppercase text-gray-400 block' },
                'Nombre de la Cuenta'
              ),
              React.createElement(
                'div',
                { className: 'flex gap-2 items-center' },
                React.createElement('input', {
                  type: 'text',
                  value: accountNameInput,
                  onChange: (e) => setAccountNameInput(e.target.value),
                  style: { padding: '0.75rem 1rem' },
                  className:
                    'flex-1 bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold text-sm dark:text-white border-2 border-gray-200 dark:border-gray-700 focus:border-[#E32636]',
                  required: true
                }),
                React.createElement(
                  'button',
                  {
                    type: 'submit',
                    disabled:
                      !accountNameInput.trim() || accountNameInput.trim() === selectedAccountMenu,
                    className: `px-4 py-3 rounded-2xl font-black text-xs text-white transition shrink-0 ${
                      accountNameInput.trim() && accountNameInput.trim() !== selectedAccountMenu
                        ? 'bg-[#E32636] hover:bg-red-700 shadow-md active:scale-95'
                        : 'bg-gray-400 dark:bg-gray-700 opacity-50 cursor-not-allowed'
                    }`
                  },
                  'Guardar'
                )
              )
            ),

            React.createElement(
              'div',
              {
                className:
                  'p-4 rounded-2xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 space-y-1'
              },
              React.createElement(
                'span',
                { className: 'text-[11px] font-bold uppercase text-gray-400 block' },
                'Saldo Actual'
              ),
              React.createElement(
                'p',
                {
                  className: `text-2xl font-black ${
                    accBalance >= 0 ? 'text-green-500' : 'text-[#E32636]'
                  }`
                },
                formatMoney(accBalance)
              )
            ),

            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => {
                  const targetAcc = selectedAccountMenu;
                  setSelectedAccountMenu(null);
                  if (onAddIncomeForAccount) onAddIncomeForAccount(targetAcc);
                },
                className:
                  'w-full bg-green-600 hover:bg-green-700 text-white py-3.5 px-4 rounded-2xl font-black text-sm flex items-center justify-center gap-2 shadow-md active:scale-95 transition-all'
              },
              React.createElement(Plus, { size: 18 }),
              React.createElement('span', null, 'Agregar Ingreso')
            ),

            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => {
                  const targetAcc = selectedAccountMenu;
                  setSelectedAccountMenu(null);
                  handleDeleteAccount(targetAcc);
                },
                className:
                  'w-full flex items-center justify-center gap-2 bg-red-500/10 hover:bg-[#E32636] text-[#E32636] hover:text-white font-black text-sm py-3.5 px-4 rounded-2xl border border-red-500/30 transition active:scale-95'
              },
              React.createElement(Trash2, { size: 16 }),
              React.createElement('span', null, 'Borrar Cuenta')
            )
          );
        })()
      ),

    // Modal: Crear Nueva Cuenta
    showAddAccount &&
      React.createElement(
        Modal,
        { title: 'Nueva Cuenta', onClose: () => setShowAddAccount(false) },
        React.createElement(
          'form',
          { onSubmit: handleAddAccount, className: 'space-y-4' },
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
              'Nombre de la cuenta'
            ),
            React.createElement('input', {
              type: 'text',
              value: newAccountName,
              onChange: (e) => setNewAccountName(e.target.value),
              placeholder: 'Ej. Nequi, Bancolombia, Caja',
              style: { padding: '0.875rem 1rem' },
              className:
                'w-full p-3.5 bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold dark:text-white border-2 border-transparent focus:border-[#E32636]',
              required: true,
              autoFocus: true
            })
          ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
              'Saldo Inicial (Opcional)'
            ),
            React.createElement('input', {
              type: 'text',
              inputMode: 'decimal',
              value: formatAmountWithSeparators(newAccountInitialBalance),
              onChange: (e) => setNewAccountInitialBalance(sanitizeAmountInput(e.target.value)),
              placeholder: '0.00',
              style: { padding: '0.875rem 1rem' },
              className:
                'w-full p-3.5 bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-black text-lg dark:text-white border-2 border-transparent focus:border-[#E32636]'
            })
          ),
          React.createElement(
            'button',
            {
              type: 'submit',
              className:
                'w-full bg-[#E32636] hover:bg-red-700 text-white font-black py-3.5 rounded-2xl transition'
            },
            'CREAR CUENTA'
          )
        )
      ),

    // Modal: Crear / Editar Fuente de Ingreso
    showSourceModal &&
      React.createElement(
        Modal,
        {
          title: editingSource ? 'Editar Fuente' : 'Nueva Fuente de Ingreso',
          onClose: () => setShowSourceModal(false)
        },
        React.createElement(
          'form',
          { onSubmit: handleSaveSource, className: 'space-y-4' },
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
              'Nombre de la Fuente'
            ),
            React.createElement('input', {
              type: 'text',
              value: sourceNameInput,
              onChange: (e) => setSourceNameInput(e.target.value),
              placeholder: 'Ej. Salario, Pago, Freelance',
              style: { padding: '0.875rem 1rem' },
              className:
                'w-full p-3.5 bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold dark:text-white border-2 border-transparent focus:border-green-500',
              required: true,
              autoFocus: true
            })
          ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-[11px] font-bold uppercase text-gray-400 block mb-1' },
              'Cuenta de Capital Destino (Por defecto)'
            ),
            React.createElement(
              'select',
              {
                value: sourceAccountInput,
                onChange: (e) => setSourceAccountInput(e.target.value),
                style: { padding: '0.875rem 1rem' },
                className:
                  'w-full p-3.5 bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold dark:text-white border-2 border-transparent focus:border-green-500'
              },
              methods.map((m) => React.createElement('option', { key: m, value: m }, m))
            )
          ),
          React.createElement(
            'button',
            {
              type: 'submit',
              className:
                'w-full bg-green-600 hover:bg-green-700 text-white font-black py-3.5 rounded-2xl transition'
            },
            editingSource ? 'ACTUALIZAR FUENTE' : 'GUARDAR FUENTE'
          )
        )
      )
  );
}

// ============================================================================
// MÓDULO 5: VISTA CONFIGURACIÓN (PREFERENCIAS + BACKUP MULTIPLATAFORMA .JSON)
// ============================================================================
function TabConfiguracion({
  darkMode,
  setDarkMode,
  decimals,
  setDecimals,
  appScale,
  setAppScale,
  showSpendingGoal,
  setShowSpendingGoal,
  setShowAbout,
  appState,
  onImportProfile,
  onResetProfile,
  requestConfirm,
  showToast
}) {
  const fileInputRef = useRef(null);
  const [showDeleteProfileModal, setShowDeleteProfileModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  // Respaldo manual en caso de WebView Android sin plugins nativos de archivo
  const [manualBackupModal, setManualBackupModal] = useState(null);
  const [copiedBackup, setCopiedBackup] = useState(false);

  // Modal de importación (por archivo .json o pegando el código JSON)
  const [showImportModal, setShowImportModal] = useState(false);
  const [pastedJsonText, setPastedJsonText] = useState('');

  const scalePercent = Math.max(0, Math.min(100, Math.round(((appScale - 8) / (22 - 8)) * 100)));
  const isDeletePhraseValid = deleteConfirmText.trim().toLowerCase() === 'borrar perfil';

  const handleConfirmDeleteProfile = (e) => {
    e.preventDefault();
    if (!isDeletePhraseValid) return;
    setShowDeleteProfileModal(false);
    setDeleteConfirmText('');
    if (onResetProfile) {
      onResetProfile();
    }
  };

  // Exportar perfil completo multiplataforma (Navegador Web + Capacitor Android WebView)
  const handleExportProfile = async () => {
    if (isExporting) return;
    setIsExporting(true);

    const fileName = `hestia-backup-${getTodayLocalISO()}.json`;
    let jsonString = '';

    try {
      const payload = {
        app: 'Hestia',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        data: appState
      };
      jsonString = JSON.stringify(payload, null, 2);
    } catch (serializeErr) {
      setIsExporting(false);
      showToast('No se pudieron serializar los datos del perfil', 'error');
      return;
    }

    try {
      // 1. FLUJO NATIVO CAPACITOR / ANDROID WEBVIEW
      if (isCapacitorNativeEnvironment()) {
        const cap = window.Capacitor;
        const plugins = (cap && cap.Plugins) || {};
        const Filesystem = plugins.Filesystem || window.CapacitorFilesystem;
        const Share = plugins.Share || window.CapacitorShare;

        if (Filesystem && typeof Filesystem.writeFile === 'function') {
          try {
            // Escribir en directorio CACHE (no requiere permisos de almacenamiento en Android 10+)
            const writeResult = await Filesystem.writeFile({
              path: fileName,
              data: jsonString,
              directory: 'CACHE',
              encoding: 'utf8',
              recursive: true
            });

            let fileUri = writeResult && writeResult.uri ? writeResult.uri : '';
            if (!fileUri && typeof Filesystem.getUri === 'function') {
              const uriResult = await Filesystem.getUri({
                path: fileName,
                directory: 'CACHE'
              });
              fileUri = uriResult && uriResult.uri ? uriResult.uri : '';
            }

            // Si @capacitor/share está disponible, abrir hoja nativa para guardar en Descargas/Drive o compartir
            if (Share && typeof Share.share === 'function' && fileUri) {
              try {
                await Share.share({
                  title: fileName,
                  text: 'Respaldo de perfil financiero Hestia (.json)',
                  url: fileUri,
                  dialogTitle: 'Guardar o compartir respaldo (.json)'
                });
                showToast(`Respaldo exportado: ${fileName}`, 'success');
                return;
              } catch (shareErr) {
                if (isUserCancellationError(shareErr)) {
                  showToast('Exportación cancelada por el usuario', 'info');
                  return;
                }
                throw shareErr;
              }
            }

            // Si Share no está disponible, intentar guardar en DOCUMENTS como alternativa nativa
            await Filesystem.writeFile({
              path: fileName,
              data: jsonString,
              directory: 'DOCUMENTS',
              encoding: 'utf8',
              recursive: true
            });
            showToast(`Respaldo guardado en Documentos: ${fileName}`, 'success');
            return;
          } catch (nativeErr) {
            if (isUserCancellationError(nativeErr)) {
              showToast('Exportación cancelada por el usuario', 'info');
              return;
            }
            console.warn('Fallo en plugins nativos Capacitor, intentando fallback compatible:', nativeErr);
          }
        }

        // Fallback 1 en Android WebView: Web Share API con File (Android System WebView moderno)
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          try {
            const jsonFile = new File([jsonString], fileName, { type: 'application/json' });
            if (!navigator.canShare || navigator.canShare({ files: [jsonFile] })) {
              await navigator.share({
                title: fileName,
                text: 'Respaldo de perfil financiero Hestia',
                files: [jsonFile]
              });
              showToast(`Respaldo compartido: ${fileName}`, 'success');
              return;
            }
          } catch (webShareErr) {
            if (isUserCancellationError(webShareErr)) {
              showToast('Exportación cancelada por el usuario', 'info');
              return;
            }
          }
        }

        // Fallback 2 en Android WebView sin plugins nativos: Modal de copia/descarga segura
        setCopiedBackup(false);
        setManualBackupModal({ fileName: fileName, content: jsonString });
        showToast('Usa las opciones de guardado manual en pantalla', 'info');
        return;
      }

      // 2. FLUJO ESTÁNDAR EN NAVEGADOR WEB / ESCRITORIO
      const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      // Liberación diferida para evitar cortes en navegadores móviles
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch (revokeErr) {}
      }, 60000);

      showToast(`Perfil exportado: ${fileName}`, 'success');
    } catch (err) {
      console.error('Error al exportar perfil:', err);
      setCopiedBackup(false);
      setManualBackupModal({ fileName: fileName, content: jsonString });
      showToast('Descarga directa bloqueada; usa el respaldo manual', 'info');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyManualBackup = async () => {
    if (!manualBackupModal || !manualBackupModal.content) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(manualBackupModal.content);
        setCopiedBackup(true);
        showToast('Respaldo JSON copiado al portapapeles', 'success');
        return;
      }
    } catch (err) {}

    try {
      const tempArea = document.createElement('textarea');
      tempArea.value = manualBackupModal.content;
      tempArea.style.position = 'fixed';
      tempArea.style.opacity = '0';
      document.body.appendChild(tempArea);
      tempArea.focus();
      tempArea.select();
      document.execCommand('copy');
      document.body.removeChild(tempArea);
      setCopiedBackup(true);
      showToast('Respaldo JSON copiado al portapapeles', 'success');
    } catch (fallbackErr) {
      showToast('Selecciona el texto y cópialo manualmente', 'info');
    }
  };

  // Validación e importación unificada (desde archivo .json o código pegado)
  const processJsonBackupString = (rawText) => {
    try {
      const cleaned = String(rawText || '').trim();
      if (!cleaned) {
        throw new Error('Pega el código JSON o selecciona un archivo primero.');
      }

      const parsed = JSON.parse(cleaned);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('El contenido no es un objeto JSON válido.');
      }

      const candidate = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;

      const hasValidStructure =
        Array.isArray(candidate.expenses) ||
        Array.isArray(candidate.incomes) ||
        Array.isArray(candidate.methods);

      if (!hasValidStructure) {
        throw new Error(
          'Esquema inválido: el código no corresponde a un respaldo de Hestia.'
        );
      }

      const expCount = Array.isArray(candidate.expenses) ? candidate.expenses.length : 0;
      const incCount = Array.isArray(candidate.incomes) ? candidate.incomes.length : 0;
      const accCount = Array.isArray(candidate.methods) ? candidate.methods.length : 0;

      setShowImportModal(false);
      setPastedJsonText('');

      requestConfirm({
        title: 'Restaurar Perfil (.json)',
        message: `Se detectaron ${accCount} cuentas, ${incCount} ingresos y ${expCount} gastos. Al continuar, se sobrescribirán tus datos locales actuales. ¿Deseas continuar?`,
        confirmLabel: 'Sobrescribir y Restaurar',
        danger: true,
        onConfirm: () => {
          onImportProfile(candidate);
        }
      });
    } catch (err) {
      showToast(err.message || 'Código o archivo JSON inválido o corrupto', 'error');
    }
  };

  const handleFileSelected = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      processJsonBackupString(event.target.result);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    };

    reader.onerror = () => {
      showToast('No se pudo leer el archivo seleccionado', 'error');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    };

    reader.readAsText(file);
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          setPastedJsonText(text);
          showToast('Código pegado desde el portapapeles', 'success');
          return;
        }
      }
      showToast('Mantén presionado el cuadro de texto y toca "Pegar"', 'info');
    } catch (err) {
      showToast('Mantén presionado el cuadro de texto y toca "Pegar"', 'info');
    }
  };

  const handleImportPastedSubmit = (e) => {
    e.preventDefault();
    processJsonBackupString(pastedJsonText);
  };

  return React.createElement(
    'div',
    { className: 'max-w-2xl mx-auto space-y-6 animate-in fade-in duration-300' },
    React.createElement(
      'h2',
      { className: 'text-2xl font-black text-gray-900 dark:text-white' },
      'Configuración'
    ),

    // Preferencias Visuales
    React.createElement(
      'div',
      {
        className:
          'bg-white dark:bg-gray-900 rounded-3xl p-5 shadow-sm border border-gray-200 dark:border-gray-800 space-y-6 hx-card'
      },
      React.createElement(
        'div',
        { className: 'flex justify-between items-center' },
        React.createElement(
          'div',
          { className: 'flex items-center' },
          darkMode
            ? React.createElement(Moon, { size: 20, className: 'mr-3 text-indigo-400' })
            : React.createElement(Sun, { size: 20, className: 'mr-3 text-yellow-500' }),
          React.createElement('span', { className: 'font-bold' }, 'Modo Oscuro')
        ),
        React.createElement(
          'button',
          {
            onClick: () => setDarkMode(!darkMode),
            className: `w-12 h-6 rounded-full relative transition-colors ${
              darkMode ? 'bg-[#E32636]' : 'bg-gray-300'
            }`
          },
          React.createElement('div', {
            className: `absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${
              darkMode ? 'right-1' : 'left-1'
            }`
          })
        )
      ),

      React.createElement(
        'div',
        { className: 'flex justify-between items-center pt-4 border-t border-gray-100 dark:border-gray-800' },
        React.createElement(
          'div',
          { className: 'flex items-center' },
          React.createElement(Target, { size: 20, className: 'mr-3 text-[#E32636]' }),
          React.createElement('span', { className: 'font-bold' }, 'Meta de Gasto en Inicio')
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => setShowSpendingGoal(!showSpendingGoal),
            className: `w-12 h-6 rounded-full relative transition-colors ${
              showSpendingGoal ? 'bg-[#E32636]' : 'bg-gray-300'
            }`
          },
          React.createElement('div', {
            className: `absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${
              showSpendingGoal ? 'right-1' : 'left-1'
            }`
          })
        )
      ),

      React.createElement(
        'div',
        { className: 'space-y-3 pt-4 border-t border-gray-100 dark:border-gray-800' },
        React.createElement(
          'div',
          { className: 'flex items-center' },
          React.createElement(DollarSign, { size: 20, className: 'mr-3 text-green-500' }),
          React.createElement('span', { className: 'font-bold' }, 'Decimales')
        ),
        React.createElement(
          'div',
          { className: 'flex bg-gray-100 dark:bg-gray-800 rounded-xl p-1' },
          [0, 1, 2].map((n) =>
            React.createElement(
              'button',
              {
                key: n,
                onClick: () => setDecimals(n),
                className: `flex-1 py-2 rounded-lg font-black transition-all ${
                  decimals === n
                    ? 'bg-white dark:bg-gray-700 text-[#E32636] shadow-sm'
                    : 'text-gray-400'
                }`
              },
              n
            )
          )
        )
      ),

      React.createElement(
        'div',
        { className: 'space-y-3 pt-4 border-t border-gray-100 dark:border-gray-800' },
        React.createElement(
          'div',
          { className: 'flex items-center justify-between gap-2' },
          React.createElement(
            'div',
            { className: 'flex items-center' },
            React.createElement(Settings, { size: 20, className: 'mr-3 text-blue-500' }),
            React.createElement('span', { className: 'font-bold' }, 'Tamaño de Interfaz')
          ),
          React.createElement(
            'div',
            { className: 'flex items-center gap-1.5' },
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setAppScale(Math.max(8, appScale - 1)),
                title: 'Reducir tamaño',
                className:
                  'w-7 h-7 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 font-black text-sm flex items-center justify-center text-gray-700 dark:text-gray-200 transition'
              },
              '-'
            ),
            React.createElement(
              'span',
              {
                className:
                  'text-xs font-black text-[#E32636] bg-red-500/10 px-2.5 py-1 rounded-lg min-w-[3.2rem] text-center'
              },
              `${appScale}px`
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setAppScale(Math.min(22, appScale + 1)),
                title: 'Aumentar tamaño',
                className:
                  'w-7 h-7 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 font-black text-sm flex items-center justify-center text-gray-700 dark:text-gray-200 transition'
              },
              '+'
            ),
            appScale !== 16 &&
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => setAppScale(16),
                  className:
                    'text-[10px] font-bold text-gray-400 hover:text-gray-200 px-2 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 transition'
                },
                '16px'
              )
          )
        ),
        React.createElement(
          'div',
          { className: 'py-1' },
          React.createElement('input', {
            type: 'range',
            min: '8',
            max: '22',
            step: '1',
            value: appScale,
            onChange: (e) => setAppScale(Number(e.target.value)),
            style: {
              background: `linear-gradient(to right, #E32636 0%, #E32636 ${scalePercent}%, ${
                darkMode ? '#4A4142' : '#E3DCD9'
              } ${scalePercent}%, ${darkMode ? '#4A4142' : '#E3DCD9'} 100%)`
            },
            className: 'hestia-slider'
          })
        ),
        React.createElement(
          'div',
          { className: 'flex justify-between text-[10px] text-gray-400 font-bold uppercase' },
          React.createElement('span', null, '8px (Min)'),
          React.createElement('span', null, '16px (Normal)'),
          React.createElement('span', null, '22px (Max)')
        )
      )
    ),

    // Módulo: Backup y Portabilidad (.json)
    React.createElement(
      'div',
      {
        className:
          'bg-white dark:bg-gray-900 rounded-3xl p-5 shadow-sm border border-gray-200 dark:border-gray-800 space-y-4 hx-card'
      },
      React.createElement(
        'div',
        null,
        React.createElement(
          'h3',
          { className: 'font-black text-base text-gray-900 dark:text-white' },
          'Backup y Portabilidad'
        ),
        React.createElement(
          'p',
          { className: 'text-xs text-gray-500 dark:text-gray-400 mt-0.5' },
          'Exporta o restaura tus cuentas, fuentes, historial y preferencias en formato JSON'
        )
      ),

      React.createElement(
        'div',
        { className: 'grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1' },
        React.createElement(
          'button',
          {
            type: 'button',
            disabled: isExporting,
            onClick: handleExportProfile,
            className: `flex items-center justify-center gap-2 bg-gray-900 dark:bg-gray-800 hover:bg-gray-800 dark:hover:bg-gray-700 text-white font-black text-xs py-3.5 px-4 rounded-2xl border border-gray-700 transition active:scale-95 ${
              isExporting ? 'opacity-40 cursor-not-allowed' : ''
            }`
          },
          React.createElement(Download, { size: 16, className: 'text-green-400' }),
          React.createElement('span', null, isExporting ? 'Exportando...' : 'Exportar Perfil (.json)')
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => {
              setPastedJsonText('');
              setShowImportModal(true);
            },
            className:
              'flex items-center justify-center gap-2 bg-[#E32636] hover:bg-red-700 text-white font-black text-xs py-3.5 px-4 rounded-2xl shadow-md transition active:scale-95'
          },
          React.createElement(Upload, { size: 16 }),
          React.createElement('span', null, 'Importar Perfil (.json)')
        ),
        React.createElement('input', {
          ref: fileInputRef,
          type: 'file',
          accept: '.json,application/json',
          onChange: handleFileSelected,
          className: 'hidden'
        })
      )
    ),

    // Modal de importación: archivo .json o pegar código JSON directamente
    showImportModal &&
      React.createElement(
        Modal,
        {
          title: 'Importar Perfil',
          onClose: () => {
            setShowImportModal(false);
            setPastedJsonText('');
          }
        },
        React.createElement(
          'div',
          { className: 'space-y-4' },
          React.createElement(
            'div',
            { className: 'space-y-2' },
            React.createElement(
              'p',
              { className: 'text-xs text-gray-500 dark:text-gray-300 leading-relaxed' },
              'Selecciona un archivo de respaldo ',
              React.createElement('strong', { className: 'text-gray-800 dark:text-white' }, '.json'),
              ' desde tu dispositivo o pega el código generado por Hestia:'
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => fileInputRef.current && fileInputRef.current.click(),
                style: { padding: '0.85rem 1rem' },
                className:
                  'w-full flex items-center justify-center gap-2 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-white font-black text-xs rounded-2xl border border-gray-200 dark:border-gray-700 transition active:scale-95'
              },
              React.createElement(Upload, { size: 16, className: 'text-[#E32636]' }),
              React.createElement('span', null, 'Seleccionar archivo (.json)')
            )
          ),

          React.createElement(
            'div',
            { className: 'flex items-center gap-3 py-1' },
            React.createElement('div', { className: 'flex-1 h-px bg-gray-200 dark:bg-gray-800' }),
            React.createElement(
              'span',
              { className: 'text-[10px] font-bold uppercase tracking-wider text-gray-400' },
              'o pega el código'
            ),
            React.createElement('div', { className: 'flex-1 h-px bg-gray-200 dark:bg-gray-800' })
          ),

          React.createElement(
            'form',
            { onSubmit: handleImportPastedSubmit, className: 'space-y-3' },
            React.createElement(
              'div',
              { className: 'flex items-center justify-between gap-2' },
              React.createElement(
                'label',
                { className: 'text-[11px] font-bold uppercase text-gray-400' },
                'Código de respaldo (JSON)'
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: handlePasteFromClipboard,
                  className:
                    'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold text-[11px] transition'
                },
                React.createElement(ClipboardPaste, { size: 13, className: 'text-green-500' }),
                React.createElement('span', null, 'Pegar del portapapeles')
              )
            ),
            React.createElement('textarea', {
              value: pastedJsonText,
              onChange: (e) => setPastedJsonText(e.target.value),
              rows: 6,
              placeholder: '{"app": "Hestia", "schemaVersion": 2, "data": { ... }}',
              style: { padding: '0.875rem 1rem' },
              className:
                'w-full bg-gray-50 dark:bg-gray-800 rounded-2xl text-xs font-mono dark:text-gray-100 border-2 border-gray-200 dark:border-gray-700 focus:border-[#E32636] outline-none transition-colors'
            }),
            React.createElement(
              'div',
              { className: 'flex gap-2.5 pt-1' },
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => {
                    setShowImportModal(false);
                    setPastedJsonText('');
                  },
                  className:
                    'flex-1 py-3 px-4 rounded-2xl font-bold text-xs bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition'
                },
                'Cancelar'
              ),
              React.createElement(
                'button',
                {
                  type: 'submit',
                  disabled: !pastedJsonText.trim(),
                  className: `flex-1 py-3 px-4 rounded-2xl font-black text-xs text-white transition ${
                    pastedJsonText.trim()
                      ? 'bg-[#E32636] hover:bg-red-700 shadow-lg active:scale-95'
                      : 'bg-[#E32636] opacity-40 cursor-not-allowed'
                  }`
                },
                'Restaurar Código'
              )
            )
          )
        )
      ),

    // Modal de respaldo manual en WebView sin puente de archivos nativo
    manualBackupModal &&
      React.createElement(
        Modal,
        {
          title: 'Respaldo de Perfil (.json)',
          onClose: () => setManualBackupModal(null)
        },
        React.createElement(
          'div',
          { className: 'space-y-4' },
          React.createElement(
            'p',
            { className: 'text-xs text-gray-500 dark:text-gray-300 leading-relaxed' },
            'Copia el contenido de tu respaldo ',
            React.createElement('strong', { className: 'text-white' }, manualBackupModal.fileName),
            ' para guardarlo en tus notas, correo o archivo:'
          ),
          React.createElement('textarea', {
            readOnly: true,
            value: manualBackupModal.content,
            rows: 6,
            onFocus: (e) => e.target.select(),
            style: { padding: '0.875rem 1rem' },
            className:
              'w-full p-3 bg-gray-50 dark:bg-gray-800 rounded-2xl text-[11px] font-mono dark:text-gray-200 border border-gray-200 dark:border-gray-700 outline-none'
          }),
          React.createElement(
            'div',
            { className: 'flex gap-2.5' },
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setManualBackupModal(null),
                className:
                  'flex-1 py-3 rounded-2xl font-bold text-xs bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
              },
              'Cerrar'
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: handleCopyManualBackup,
                className:
                  'flex-1 py-3 rounded-2xl font-black text-xs text-white bg-green-600 hover:bg-green-700 flex items-center justify-center gap-1.5'
              },
              copiedBackup
                ? React.createElement(Check, { size: 15 })
                : React.createElement(CopyIcon, { size: 15 }),
              React.createElement('span', null, copiedBackup ? 'Copiado' : 'Copiar JSON')
            )
          )
        )
      ),

    // Acerca de la App
    React.createElement(
      'div',
      {
        className:
          'bg-white dark:bg-gray-900 rounded-3xl p-5 shadow-sm border border-gray-200 dark:border-gray-800 hx-card'
      },
      React.createElement(
        'div',
        {
          className: 'flex justify-between items-center cursor-pointer',
          onClick: () => setShowAbout(true)
        },
        React.createElement(
          'div',
          { className: 'flex items-center text-gray-800 dark:text-white' },
          React.createElement(Info, { size: 20, className: 'mr-3 text-blue-500' }),
          React.createElement('span', { className: 'font-bold' }, 'Acerca de la App')
        ),
        React.createElement(ChevronDown, { size: 18, className: 'text-gray-400 -rotate-90' })
      )
    ),

    // Zona de Peligro: Borrar Perfil
    React.createElement(
      'div',
      {
        className:
          'bg-white dark:bg-gray-900 rounded-3xl p-5 shadow-sm border border-red-500/30 space-y-3 hx-card'
      },
      React.createElement(
        'div',
        null,
        React.createElement(
          'h3',
          { className: 'font-black text-base text-[#E32636]' },
          'Zona de Peligro'
        ),
        React.createElement(
          'p',
          { className: 'text-xs text-gray-500 dark:text-gray-400 mt-0.5' },
          'Elimina permanentemente todas tus cuentas, fuentes, ingresos, gastos y configuraciones locales.'
        )
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            setDeleteConfirmText('');
            setShowDeleteProfileModal(true);
          },
          style: { padding: '0.875rem 1.25rem' },
          className:
            'w-full flex items-center justify-center gap-2 bg-red-500/10 hover:bg-[#E32636] text-[#E32636] hover:text-white font-black text-xs py-3.5 px-4 rounded-2xl border border-red-500/30 transition active:scale-95'
        },
        React.createElement(Trash2, { size: 16 }),
        React.createElement('span', null, 'Borrar Perfil')
      )
    ),

    showDeleteProfileModal &&
      React.createElement(
        Modal,
        {
          title: 'Borrar Perfil',
          onClose: () => {
            setShowDeleteProfileModal(false);
            setDeleteConfirmText('');
          }
        },
        React.createElement(
          'form',
          { onSubmit: handleConfirmDeleteProfile, className: 'space-y-4' },
          React.createElement(
            'div',
            { className: 'flex items-start gap-3 p-3.5 rounded-2xl bg-red-500/10 text-[#E32636]' },
            React.createElement(AlertTriangle, { size: 20, className: 'shrink-0 mt-0.5' }),
            React.createElement(
              'p',
              { className: 'text-xs font-semibold leading-relaxed' },
              'Esta acción es irreversible. Se eliminarán todos los registros y se restaurará la aplicación a sus valores iniciales.'
            )
          ),
          React.createElement(
            'div',
            null,
            React.createElement(
              'label',
              { className: 'text-xs text-gray-500 dark:text-gray-300 block mb-2' },
              'Para confirmar, escribe exactamente ',
              React.createElement(
                'strong',
                { className: 'text-[#E32636] font-black select-all px-1' },
                'borrar perfil'
              ),
              ':'
            ),
            React.createElement('input', {
              type: 'text',
              value: deleteConfirmText,
              onChange: (e) => setDeleteConfirmText(e.target.value),
              placeholder: 'borrar perfil',
              autoFocus: true,
              style: { padding: '0.875rem 1.1rem' },
              className:
                'w-full px-4 py-3.5 bg-gray-50 dark:bg-gray-800 rounded-2xl outline-none font-bold text-sm dark:text-white border-2 border-transparent focus:border-[#E32636]'
            })
          ),
          React.createElement(
            'div',
            { className: 'flex gap-2.5 pt-1' },
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => {
                  setShowDeleteProfileModal(false);
                  setDeleteConfirmText('');
                },
                className:
                  'flex-1 py-3 px-4 rounded-2xl font-bold text-xs bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition'
              },
              'Cancelar'
            ),
            React.createElement(
              'button',
              {
                type: 'submit',
                disabled: !isDeletePhraseValid,
                className: `flex-1 py-3 px-4 rounded-2xl font-black text-xs text-white transition ${
                  isDeletePhraseValid
                    ? 'bg-[#E32636] hover:bg-red-700 shadow-lg active:scale-95'
                    : 'bg-[#E32636] opacity-40 cursor-not-allowed'
                }`
              },
              'Eliminar Todo'
            )
          )
        )
      ),

    React.createElement(
      'div',
      { className: 'p-2 text-center' },
      React.createElement(
        'p',
        { className: 'text-[10px] text-gray-400 font-bold uppercase tracking-widest' },
        `Hestia Económica v${APP_VERSION}`
      )
    )
  );
}

// ============================================================================
// FORMULARIO MODAL: NUEVO / EDITAR GASTO
// ============================================================================
function ExpenseFormModal({
  expense,
  onSave,
  onClose,
  categories,
  methods,
  responsibles,
  setCategories,
  setMethods,
  setResponsibles,
  requestConfirm
}) {
  const [amount, setAmount] = useState(expense ? expense.amount.toString() : '');
  const [description, setDescription] = useState(expense ? expense.description : '');
  const [date, setDate] = useState(expense ? expense.date : getTodayLocalISO());
  const [category, setCategory] = useState(expense ? expense.category : categories[0] || '');
  const [method, setMethod] = useState(expense ? expense.method : methods[0] || '');
  const [responsible, setResponsible] = useState(
    expense ? expense.responsible : responsibles[0] || ''
  );
  const [showCalc, setShowCalc] = useState(false);

  useEffect(() => {
    if (!category && categories.length > 0) setCategory(categories[0]);
    if (!method && methods.length > 0) setMethod(methods[0]);
    if (!responsible && responsibles.length > 0) setResponsible(responsibles[0]);
  }, [categories, methods, responsibles, category, method, responsible]);

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    const parsed = parseFloat(amount);
    if (!amount || isNaN(parsed) || !description) return;
    onSave({
      id: expense ? expense.id : Date.now().toString(),
      amount: parsed,
      description: description.trim(),
      date: date || getTodayLocalISO(),
      category: category || 'General',
      method: method || 'Efectivo',
      responsible: responsible || 'Yo'
    });
  };

  return renderModalPortal(
    React.createElement(
      'div',
      {
        className: 'hx-portal-scope hx-backdrop z-[60]'
      },
      React.createElement(
        'div',
        {
          className:
            'bg-white dark:bg-gray-900 w-full max-w-md rounded-3xl p-6 shadow-2xl border border-gray-200 dark:border-gray-800 max-h-[90vh] overflow-y-auto hx-modal'
        },
        React.createElement(
          'div',
          { className: 'flex justify-between items-center mb-6' },
          React.createElement(
            'h2',
            { className: 'text-xl font-black dark:text-white flex items-center gap-2' },
            expense
              ? React.createElement(Edit2, { className: 'text-[#E32636]', size: 20 })
              : React.createElement(Plus, { className: 'text-[#E32636]', size: 20 }),
            React.createElement('span', null, expense ? 'Editar Gasto' : 'Nuevo Gasto')
          ),
          React.createElement(
            'button',
            {
              onClick: onClose,
              className: 'p-2 bg-gray-100 dark:bg-gray-800 rounded-full text-gray-500 hover:text-gray-300'
            },
            React.createElement(X, { size: 20 })
          )
        ),

        React.createElement(
          'form',
          { onSubmit: handleSubmit, className: 'space-y-4' },
          React.createElement(
            'div',
            { className: 'flex space-x-2' },
            React.createElement(
              'div',
              { className: 'flex-1 relative' },
              React.createElement(
                'span',
                {
                  style: { left: '0.95rem' },
                  className: 'absolute top-1/2 -translate-y-1/2 text-gray-400 font-bold pointer-events-none'
                },
                '$'
              ),
              React.createElement('input', {
                type: 'text',
                inputMode: 'decimal',
                value: formatAmountWithSeparators(amount),
                onChange: (e) => setAmount(sanitizeAmountInput(e.target.value)),
                required: true,
                placeholder: '0.00',
                style: { paddingLeft: '2.25rem' },
                className:
                  'w-full bg-gray-50 dark:bg-gray-800 border-2 border-transparent focus:border-[#E32636] rounded-2xl py-4 pr-4 text-xl font-black outline-none dark:text-white transition-all'
              })
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setShowCalc(true),
                className:
                  'bg-gray-100 dark:bg-gray-800 px-4 rounded-2xl text-[#E32636] border-2 border-transparent hover:border-[#E32636] transition-colors'
              },
              React.createElement(Calculator, { size: 24 })
            )
          ),

          React.createElement('input', {
            type: 'text',
            value: description,
            onChange: (e) => setDescription(e.target.value),
            required: true,
            placeholder: 'Descripción del gasto',
            className:
              'w-full bg-gray-50 dark:bg-gray-800 border-2 border-transparent focus:border-[#E32636] rounded-2xl p-4 outline-none dark:text-white transition-colors'
          }),

          React.createElement(
            'div',
            { className: 'relative' },
            React.createElement(Calendar, {
              className: 'absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none',
              size: 18
            }),
            React.createElement('input', {
              type: 'date',
              value: date,
              onChange: (e) => setDate(e.target.value),
              className:
                'w-full bg-gray-50 dark:bg-gray-800 border-2 border-transparent focus:border-[#E32636] rounded-2xl p-4 pl-12 outline-none dark:text-white dark:[color-scheme:dark] transition-colors'
            })
          ),

          React.createElement(
            'div',
            { className: 'grid grid-cols-3 gap-2 pt-2 w-full' },
            React.createElement(FancyDropdown, {
              label: 'Uso',
              icon: Tag,
              value: category,
              onChange: setCategory,
              options: categories,
              setOptions: setCategories,
              isCompact: true,
              accentColor: '#E32636',
              requestConfirm: requestConfirm
            }),
            React.createElement(FancyDropdown, {
              label: 'Cuenta',
              icon: CreditCard,
              value: method,
              onChange: setMethod,
              options: methods,
              setOptions: setMethods,
              isCompact: true,
              accentColor: '#E32636',
              requestConfirm: requestConfirm
            }),
            React.createElement(FancyDropdown, {
              label: 'Resp.',
              icon: User,
              value: responsible,
              onChange: setResponsible,
              options: responsibles,
              setOptions: setResponsibles,
              isCompact: true,
              accentColor: '#E32636',
              requestConfirm: requestConfirm
            })
          ),

          React.createElement(
            'button',
            {
              type: 'submit',
              className:
                'w-full bg-[#E32636] text-white font-black text-base py-4 rounded-2xl shadow-xl hover:bg-red-700 active:scale-95 transition-all mt-4'
            },
            expense ? 'ACTUALIZAR GASTO' : 'REGISTRAR GASTO'
          )
        )
      ),

      showCalc &&
        React.createElement(CalculatorModal, {
          onResult: (val) => {
            setAmount(val.toString());
            setShowCalc(false);
          },
          onClose: () => setShowCalc(false)
        })
    )
  );
}

// ============================================================================
// FORMULARIO MODAL: NUEVO / EDITAR INGRESO
// ============================================================================
function IncomeFormModal({
  income,
  defaultMethod,
  onSave,
  onClose,
  incomeSources,
  setIncomeSources,
  methods,
  setMethods,
  responsibles,
  setResponsibles,
  requestConfirm
}) {
  const initialSourceObj = income
    ? incomeSources.find((s) => s.name === income.source) || incomeSources[0]
    : incomeSources[0];

  const [amount, setAmount] = useState(income ? income.amount.toString() : '');
  const [description, setDescription] = useState(income ? income.description : '');
  const [date, setDate] = useState(income ? income.date : getTodayLocalISO());
  const [source, setSource] = useState(
    income ? income.source : initialSourceObj ? initialSourceObj.name : 'Salario'
  );
  const [method, setMethod] = useState(
    income
      ? income.method
      : defaultMethod && methods.includes(defaultMethod)
      ? defaultMethod
      : initialSourceObj && methods.includes(initialSourceObj.defaultAccount)
      ? initialSourceObj.defaultAccount
      : methods[0] || ''
  );
  const [responsible, setResponsible] = useState(
    income ? income.responsible : responsibles[0] || ''
  );
  const [showCalc, setShowCalc] = useState(false);

  const handleSourceChange = (selectedSourceName) => {
    setSource(selectedSourceName);
    const matched = incomeSources.find((s) => s.name === selectedSourceName);
    if (!defaultMethod && matched && matched.defaultAccount && methods.includes(matched.defaultAccount)) {
      setMethod(matched.defaultAccount);
    }
  };

  const handleAddSourceOption = (newName) => {
    const newObj = {
      id: `src-${Date.now()}`,
      name: newName,
      defaultAccount: method || methods[0] || 'Efectivo'
    };
    setIncomeSources((prev) => [...prev, newObj]);
    setSource(newName);
  };

  const handleRemoveSourceOption = (optName) => {
    const filtered = incomeSources.filter((s) => s.name !== optName);
    setIncomeSources(filtered);
    if (source === optName) {
      setSource(filtered[0] ? filtered[0].name : '');
    }
  };

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    const parsed = parseFloat(amount);
    if (!amount || isNaN(parsed) || !description) return;
    onSave({
      id: income ? income.id : Date.now().toString(),
      amount: parsed,
      description: description.trim(),
      date: date || getTodayLocalISO(),
      source: source || 'Salario',
      method: method || methods[0] || 'Efectivo',
      responsible: responsible || 'Yo'
    });
  };

  return renderModalPortal(
    React.createElement(
      'div',
      {
        className: 'hx-portal-scope hx-backdrop z-[60]'
      },
      React.createElement(
        'div',
        {
          className:
            'bg-white dark:bg-gray-900 w-full max-w-md rounded-3xl p-6 shadow-2xl border border-gray-200 dark:border-gray-800 max-h-[90vh] overflow-y-auto hx-modal is-income'
        },
        React.createElement(
          'div',
          { className: 'flex justify-between items-center mb-6' },
          React.createElement(
            'h2',
            { className: 'text-xl font-black dark:text-white flex items-center gap-2' },
            income
              ? React.createElement(Edit2, { className: 'text-green-500', size: 20 })
              : React.createElement(Plus, { className: 'text-green-500', size: 20 }),
            React.createElement('span', null, income ? 'Editar Ingreso' : 'Nuevo Ingreso')
          ),
          React.createElement(
            'button',
            {
              onClick: onClose,
              className: 'p-2 bg-gray-100 dark:bg-gray-800 rounded-full text-gray-500 hover:text-gray-300'
            },
            React.createElement(X, { size: 20 })
          )
        ),

        React.createElement(
          'form',
          { onSubmit: handleSubmit, className: 'space-y-4' },
          React.createElement(
            'div',
            { className: 'flex space-x-2' },
            React.createElement(
              'div',
              { className: 'flex-1 relative' },
              React.createElement(
                'span',
                {
                  style: { left: '0.95rem' },
                  className: 'absolute top-1/2 -translate-y-1/2 text-gray-400 font-bold pointer-events-none'
                },
                '$'
              ),
              React.createElement('input', {
                type: 'text',
                inputMode: 'decimal',
                value: formatAmountWithSeparators(amount),
                onChange: (e) => setAmount(sanitizeAmountInput(e.target.value)),
                required: true,
                placeholder: '0.00',
                style: { paddingLeft: '2.25rem' },
                className:
                  'w-full bg-gray-50 dark:bg-gray-800 border-2 border-transparent focus:border-green-500 rounded-2xl py-4 pr-4 text-xl font-black outline-none dark:text-white transition-all'
              })
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                onClick: () => setShowCalc(true),
                className:
                  'bg-gray-100 dark:bg-gray-800 px-4 rounded-2xl text-green-500 border-2 border-transparent hover:border-green-500 transition-colors'
              },
              React.createElement(Calculator, { size: 24 })
            )
          ),

          React.createElement('input', {
            type: 'text',
            value: description,
            onChange: (e) => setDescription(e.target.value),
            required: true,
            placeholder: 'Descripción del ingreso (ej. Quincena, Bono)',
            className:
              'w-full bg-gray-50 dark:bg-gray-800 border-2 border-transparent focus:border-green-500 rounded-2xl p-4 outline-none dark:text-white transition-colors'
          }),

          React.createElement(
            'div',
            { className: 'relative' },
            React.createElement(Calendar, {
              className: 'absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none',
              size: 18
            }),
            React.createElement('input', {
              type: 'date',
              value: date,
              onChange: (e) => setDate(e.target.value),
              className:
                'w-full bg-gray-50 dark:bg-gray-800 border-2 border-transparent focus:border-green-500 rounded-2xl p-4 pl-12 outline-none dark:text-white dark:[color-scheme:dark] transition-colors'
            })
          ),

          React.createElement(
            'div',
            { className: 'grid grid-cols-3 gap-2 pt-2 w-full' },
            React.createElement(FancyDropdown, {
              label: 'Fuente',
              icon: Layers,
              value: source,
              onChange: handleSourceChange,
              options: incomeSources.map((s) => s.name),
              onCustomAdd: handleAddSourceOption,
              onCustomRemove: handleRemoveSourceOption,
              isCompact: true,
              accentColor: '#16a34a',
              requestConfirm: requestConfirm
            }),
            React.createElement(FancyDropdown, {
              label: 'Cuenta',
              icon: CreditCard,
              value: method,
              onChange: setMethod,
              options: methods,
              setOptions: setMethods,
              isCompact: true,
              accentColor: '#16a34a',
              requestConfirm: requestConfirm
            }),
            React.createElement(FancyDropdown, {
              label: 'Resp.',
              icon: User,
              value: responsible,
              onChange: setResponsible,
              options: responsibles,
              setOptions: setResponsibles,
              isCompact: true,
              accentColor: '#16a34a',
              requestConfirm: requestConfirm
            })
          ),

          React.createElement(
            'button',
            {
              type: 'submit',
              className:
                'w-full bg-green-600 text-white font-black text-base py-4 rounded-2xl shadow-xl hover:bg-green-700 active:scale-95 transition-all mt-4'
            },
            income ? 'ACTUALIZAR INGRESO' : 'REGISTRAR INGRESO'
          )
        )
      ),

      showCalc &&
        React.createElement(CalculatorModal, {
          onResult: (val) => {
            setAmount(val.toString());
            setShowCalc(false);
          },
          onClose: () => setShowCalc(false)
        })
    )
  );
}

// ============================================================================
// SELECTOR DESPLEGABLE INTERACTIVO (FANCY DROPDOWN)
// ============================================================================
function FancyDropdown({
  label,
  icon: Icon,
  value,
  onChange,
  options,
  setOptions,
  onCustomAdd,
  onCustomRemove,
  isCompact,
  accentColor,
  requestConfirm
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [newOpt, setNewOpt] = useState('');
  const activeHex = accentColor || '#E32636';

  const handleAdd = (e) => {
    e.preventDefault();
    const trimmed = newOpt.trim();
    if (!trimmed) return;
    if (options.includes(trimmed)) {
      onChange(trimmed);
      setNewOpt('');
      setIsOpen(false);
      return;
    }

    if (onCustomAdd) {
      onCustomAdd(trimmed);
    } else if (setOptions) {
      setOptions([...options, trimmed]);
      onChange(trimmed);
    }
    setNewOpt('');
    setIsOpen(false);
  };

  const handleRemove = (opt, e) => {
    e.stopPropagation();
    const doRemove = () => {
      if (onCustomRemove) {
        onCustomRemove(opt);
      } else if (setOptions) {
        const filtered = options.filter((o) => o !== opt);
        setOptions(filtered);
        if (value === opt) onChange(filtered[0] || '');
      }
    };

    if (requestConfirm) {
      requestConfirm({
        title: `Eliminar "${opt}"`,
        message: `¿Seguro que deseas eliminar la opción "${opt}" de la lista de ${label}?`,
        confirmLabel: 'Eliminar',
        danger: true,
        onConfirm: doRemove
      });
    } else {
      doRemove();
    }
  };

  return React.createElement(
    'div',
    { className: 'relative' },
    React.createElement(
      'button',
      {
        type: 'button',
        onClick: () => setIsOpen(true),
        className: `w-full flex items-center justify-between bg-gray-50 dark:bg-gray-800 rounded-2xl border-2 border-transparent hover:border-gray-300 dark:hover:border-gray-700 transition-colors ${
          isCompact ? 'p-3 flex-col items-start gap-1' : 'p-4'
        }`
      },
      React.createElement(
        'div',
        { className: 'flex items-center space-x-1.5 text-gray-500 dark:text-gray-400' },
        React.createElement(Icon, { size: isCompact ? 14 : 18, style: { color: activeHex } }),
        React.createElement(
          'span',
          { className: isCompact ? 'text-[10px] font-bold uppercase' : 'text-sm font-medium' },
          label
        )
      ),
      React.createElement(
        'div',
        { className: 'flex items-center justify-between w-full' },
        React.createElement(
          'span',
          {
            className: `font-bold text-gray-900 dark:text-white truncate ${
              isCompact ? 'text-xs' : 'text-sm'
            }`
          },
          value || 'Seleccionar'
        ),
        React.createElement(ChevronDown, {
          size: isCompact ? 14 : 16,
          className: 'text-gray-400 shrink-0'
        })
      )
    ),

    isOpen &&
      renderModalPortal(
        React.createElement(
          'div',
          {
            className: 'hx-portal-scope hx-backdrop z-[70]'
          },
          React.createElement(
            'div',
            {
              className:
                'bg-white dark:bg-gray-900 w-full max-w-sm rounded-3xl p-5 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-4 animate-in zoom-in-95 duration-200'
            },
            React.createElement(
              'div',
              { className: 'flex justify-between items-center pb-2 border-b dark:border-gray-800' },
              React.createElement(
                'h3',
                { className: 'font-black text-gray-800 dark:text-white uppercase text-xs tracking-wider' },
                `Seleccionar ${label}`
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => setIsOpen(false),
                  className: 'p-1.5 bg-gray-100 dark:bg-gray-800 rounded-full text-gray-500'
                },
                React.createElement(X, { size: 16 })
              )
            ),

            React.createElement(
              'div',
              { className: 'max-h-52 overflow-y-auto space-y-1.5 pr-1' },
              options.map((opt) =>
                React.createElement(
                  'div',
                  {
                    key: opt,
                    onClick: () => {
                      onChange(opt);
                      setIsOpen(false);
                    },
                    style:
                      value === opt
                        ? { backgroundColor: activeHex, color: '#ffffff' }
                        : undefined,
                    className: `flex justify-between items-center p-3 rounded-xl cursor-pointer transition-colors ${
                      value === opt
                        ? 'font-bold'
                        : 'hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300'
                    }`
                  },
                  React.createElement('span', { className: 'text-sm' }, opt),
                  React.createElement(
                    'div',
                    { className: 'flex items-center space-x-2' },
                    value === opt && React.createElement(Check, { size: 16 }),
                    React.createElement(
                      'button',
                      {
                        type: 'button',
                        onClick: (e) => handleRemove(opt, e),
                        className: `p-1 rounded-lg ${
                          value === opt ? 'hover:bg-black/20 text-white' : 'hover:bg-gray-200 text-gray-400'
                        }`
                      },
                      React.createElement(Trash2, { size: 14 })
                    )
                  )
                )
              )
            ),

            React.createElement(
              'form',
              { onSubmit: handleAdd, className: 'flex space-x-2 pt-2 border-t dark:border-gray-800' },
              React.createElement('input', {
                type: 'text',
                value: newOpt,
                onChange: (e) => setNewOpt(e.target.value),
                placeholder: `Agregar ${label.toLowerCase()}...`,
                className:
                  'flex-1 bg-gray-50 dark:bg-gray-800 border dark:border-gray-700 rounded-xl px-3 py-2 text-sm outline-none dark:text-white'
              }),
              React.createElement(
                'button',
                {
                  type: 'submit',
                  style: { backgroundColor: activeHex },
                  className: 'text-white p-2 rounded-xl font-bold px-3 active:scale-95 transition'
                },
                React.createElement(Plus, { size: 18 })
              )
            )
          )
        )
      )
  );
}

// ============================================================================
// EVALUADOR ARITMÉTICO SEGURO (SIN EVAL / SIN FUNCTION CONSTRUCTOR)
// ============================================================================
function evaluateSafeMathExpression(expr) {
  const sanitized = String(expr || '').replace(/\s+/g, '');
  if (!sanitized || !/^[0-9+\-*/().]+$/.test(sanitized)) {
    throw new Error('Expresión inválida');
  }

  let pos = 0;

  function parseExpression() {
    let val = parseTerm();
    while (pos < sanitized.length && (sanitized[pos] === '+' || sanitized[pos] === '-')) {
      const op = sanitized[pos++];
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }

  function parseTerm() {
    let val = parseFactor();
    while (pos < sanitized.length && (sanitized[pos] === '*' || sanitized[pos] === '/')) {
      const op = sanitized[pos++];
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) throw new Error('División por cero');
        val = val / right;
      } else {
        val = val * right;
      }
    }
    return val;
  }

  function parseFactor() {
    if (sanitized[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (sanitized[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (sanitized[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (sanitized[pos] !== ')') throw new Error('Paréntesis sin cerrar');
      pos++;
      return val;
    }
    const start = pos;
    while (pos < sanitized.length && /[0-9.]/.test(sanitized[pos])) {
      pos++;
    }
    const numStr = sanitized.slice(start, pos);
    if (!numStr || numStr === '.') throw new Error('Número inválido');
    const num = parseFloat(numStr);
    if (isNaN(num)) throw new Error('Número inválido');
    return num;
  }

  const result = parseExpression();
  if (pos !== sanitized.length || !isFinite(result)) {
    throw new Error('Expresión incompleta');
  }
  return result;
}

// ============================================================================
// MODAL CALCULADORA INTEGRADA
// ============================================================================
function CalculatorModal({ onResult, onClose }) {
  const [display, setDisplay] = useState('');

  const handlePress = (val) => {
    if (val === 'C') setDisplay('');
    else if (val === 'DEL') setDisplay(display.slice(0, -1));
    else if (val === '=') {
      try {
        const res = evaluateSafeMathExpression(display);
        setDisplay(Number(res.toFixed(4)).toString());
      } catch (e) {
        setDisplay('Error');
      }
    } else {
      if (display === 'Error') setDisplay(val);
      else setDisplay(display + val);
    }
  };

  const applyResult = () => {
    try {
      const res = evaluateSafeMathExpression(display);
      if (!isNaN(res)) {
        onResult(Math.abs(Number(res.toFixed(4))));
      }
    } catch (e) {
      const parsed = parseFloat(display);
      if (!isNaN(parsed)) onResult(Math.abs(parsed));
    }
  };

  const buttons = [
    '7', '8', '9', '/',
    '4', '5', '6', '*',
    '1', '2', '3', '-',
    'C', '0', '.', '+'
  ];

  return renderModalPortal(
    React.createElement(
      'div',
      {
        className: 'hx-portal-scope hx-backdrop z-[75]'
      },
      React.createElement(
        'div',
        {
          className:
            'bg-white dark:bg-gray-900 w-full max-w-xs rounded-3xl p-5 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-4'
        },
        React.createElement(
          'div',
          { className: 'flex justify-between items-center' },
          React.createElement(
            'span',
            { className: 'font-black text-xs text-gray-400 uppercase tracking-widest' },
            'Calculadora'
          ),
          React.createElement(
            'button',
            { type: 'button', onClick: onClose },
            React.createElement(X, { size: 18, className: 'text-gray-400' })
          )
        ),

        React.createElement(
          'div',
          {
            className:
              'bg-gray-100 dark:bg-gray-800 p-4 rounded-2xl text-right font-mono text-2xl font-black overflow-x-auto h-16 flex items-center justify-end dark:text-white'
          },
          display || '0'
        ),

        React.createElement(
          'div',
          { className: 'grid grid-cols-4 gap-2' },
          buttons.map((b) =>
            React.createElement(
              'button',
              {
                key: b,
                type: 'button',
                onClick: () => handlePress(b),
                className: `p-3.5 rounded-xl font-black text-lg transition-all active:scale-90 ${
                  ['/', '*', '-', '+'].includes(b)
                    ? 'bg-red-500/15 text-[#E32636]'
                    : b === 'C'
                    ? 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                    : 'bg-gray-50 dark:bg-gray-800 dark:text-white hover:bg-gray-100'
                }`
              },
              b
            )
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => handlePress('='),
              className: 'col-span-2 bg-gray-800 text-white p-3.5 rounded-xl font-black text-lg'
            },
            '='
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: applyResult,
              className:
                'col-span-2 bg-[#E32636] text-white p-3.5 rounded-xl font-black text-sm flex items-center justify-center space-x-1 shadow-lg'
            },
            React.createElement(Check, { size: 18 }),
            React.createElement('span', null, 'USAR')
          )
        )
      )
    )
  );
}

// ============================================================================
// COMPONENTE MODAL GENÉRICO Y MODAL DE CONFIRMACIÓN (PANTALLA COMPLETA)
// ============================================================================
function Modal({ title, children, onClose }) {
  return renderModalPortal(
    React.createElement(
      'div',
      {
        className: 'hx-portal-scope hx-backdrop z-[65]'
      },
      React.createElement(
        'div',
        {
          className:
            'bg-white dark:bg-gray-900 w-full max-w-md rounded-3xl p-6 shadow-2xl border border-gray-200 dark:border-gray-800 max-h-[85vh] overflow-y-auto hx-modal'
        },
        React.createElement(
          'div',
          { className: 'flex justify-between items-center mb-4 pb-3 border-b dark:border-gray-800' },
          React.createElement('h3', { className: 'font-black text-lg dark:text-white' }, title),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: onClose,
              className:
                'p-1.5 bg-gray-100 dark:bg-gray-800 rounded-full text-gray-500 hover:text-gray-300'
            },
            React.createElement(X, { size: 18 })
          )
        ),
        children
      )
    )
  );
}

function ConfirmModal({ title, message, confirmLabel, danger, onConfirm, onCancel }) {
  return renderModalPortal(
    React.createElement(
      'div',
      {
        className: 'hx-portal-scope hx-backdrop z-[75]'
      },
      React.createElement(
        'div',
        {
          className:
            'bg-white dark:bg-gray-900 w-full max-w-sm rounded-3xl p-6 shadow-2xl border border-gray-200 dark:border-gray-800 space-y-4 animate-in zoom-in-95 duration-200'
        },
        React.createElement(
          'div',
          { className: 'flex items-center gap-3' },
          React.createElement(
            'div',
            {
              className: `w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                danger ? 'bg-red-500/15 text-[#E32636]' : 'bg-blue-500/15 text-blue-400'
              }`
            },
            React.createElement(AlertTriangle, { size: 20 })
          ),
          React.createElement(
            'h3',
            { className: 'font-black text-base text-gray-900 dark:text-white' },
            title
          )
        ),
        React.createElement(
          'p',
          { className: 'text-xs text-gray-500 dark:text-gray-300 leading-relaxed' },
          message
        ),
        React.createElement(
          'div',
          { className: 'flex gap-2.5 pt-2' },
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: onCancel,
              className:
                'flex-1 py-3 px-4 rounded-2xl font-bold text-xs bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition'
            },
            'Cancelar'
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: onConfirm,
              className: `flex-1 py-3 px-4 rounded-2xl font-black text-xs text-white shadow-lg transition active:scale-95 ${
                danger ? 'bg-[#E32636] hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
              }`
            },
            confirmLabel || 'Confirmar'
          )
        )
      )
    )
  );
}

// ============================================================================
// COMPONENTES DE VISUALIZACIÓN ESTADÍSTICA RESPONSIVOS (GRÁFICOS)
// ============================================================================
function CustomPieChart({ data, colors, total, formatMoney, isExpanded }) {
  const [selectedIdx, setSelectedIdx] = useState(null);

  let cumulative = 0;
  const stops = data
    .map((d, i) => {
      const pct = total > 0 ? (d.value / total) * 100 : 0;
      const start = cumulative;
      cumulative += pct;
      return `${colors[i % colors.length]} ${start}% ${cumulative}%`;
    })
    .join(', ');

  const activeItem = selectedIdx !== null && data[selectedIdx] ? data[selectedIdx] : null;
  const activePct = activeItem && total > 0 ? ((activeItem.value / total) * 100).toFixed(1) : null;

  return React.createElement(
    'div',
    {
      className: `flex flex-col ${
        isExpanded ? 'sm:flex-row' : ''
      } items-center gap-5 w-full`
    },
    React.createElement(
      'div',
      {
        style: {
          background: `conic-gradient(${stops})`,
          width: isExpanded ? '11rem' : '9rem',
          height: isExpanded ? '11rem' : '9rem'
        },
        onClick: () => setSelectedIdx(null),
        title: 'Toca un elemento de la leyenda para ver el detalle',
        className: `${
          isExpanded ? 'w-44 h-44' : 'w-36 h-36'
        } hx-donut rounded-full relative flex items-center justify-center shrink-0 cursor-pointer transition-all`
      },
      React.createElement(
        'div',
        {
          style: {
            width: isExpanded ? '6.5rem' : '5rem',
            height: isExpanded ? '6.5rem' : '5rem'
          },
          className: `${
            isExpanded ? 'w-28 h-28' : 'w-20 h-20'
          } hx-donut-hole rounded-full flex flex-col items-center justify-center p-2 text-center shadow-inner`
        },
        activeItem
          ? React.createElement(
              React.Fragment,
              null,
              React.createElement(
                'span',
                {
                  className: 'hx-donut-label truncate max-w-full',
                  title: activeItem.label
                },
                activeItem.label
              ),
              React.createElement('span', { className: 'hx-donut-value' }, `${activePct}%`)
            )
          : React.createElement(
              React.Fragment,
              null,
              React.createElement('span', { className: 'hx-donut-label' }, 'Total'),
              React.createElement(
                'span',
                { className: 'hx-donut-value truncate max-w-full' },
                formatMoney(total)
              )
            )
      )
    ),

    React.createElement(
      'div',
      { className: 'w-full space-y-2 max-h-48 overflow-y-auto pr-1' },
      data.map((d, i) => {
        const pct = total > 0 ? ((d.value / total) * 100).toFixed(1) : '0.0';
        const isSelected = selectedIdx === i;
        return React.createElement(
          'button',
          {
            key: d.label,
            type: 'button',
            onClick: () => setSelectedIdx(isSelected ? null : i),
            className: `w-full flex items-center justify-between gap-2 text-left p-2 rounded-xl border transition ${
              isSelected
                ? 'bg-white dark:bg-gray-900 border-gray-300 dark:border-gray-600 shadow-sm'
                : 'border-transparent hover:bg-white/60 dark:hover:bg-gray-900/50'
            }`
          },
          React.createElement(
            'div',
            { className: 'flex items-center gap-2 min-w-0' },
            React.createElement('span', {
              style: { backgroundColor: colors[i % colors.length] },
              className: 'w-2.5 h-2.5 rounded-full shrink-0'
            }),
            React.createElement(
              'span',
              { className: 'text-xs font-bold text-gray-700 dark:text-gray-200 truncate' },
              d.label
            )
          ),
          React.createElement(
            'div',
            { className: 'flex items-center gap-2 shrink-0' },
            React.createElement(
              'span',
              { className: 'text-[11px] font-semibold text-gray-400' },
              `${pct}%`
            ),
            React.createElement(
              'span',
              { className: 'text-xs font-black text-gray-900 dark:text-white' },
              formatMoney(d.value)
            )
          )
        );
      })
    )
  );
}

function CustomBarChart({ data, colors, total, max, formatMoney }) {
  return React.createElement(
    'div',
    { className: 'w-full space-y-3 py-1' },
    data.map((d, i) => {
      const widthPct = max > 0 ? Math.max(4, (d.value / max) * 100) : 0;
      const sharePct = total > 0 ? ((d.value / total) * 100).toFixed(1) : '0.0';
      const barColor = colors[i % colors.length];
      return React.createElement(
        'div',
        { key: d.label, className: 'space-y-1.5' },
        React.createElement(
          'div',
          { className: 'flex items-center justify-between gap-2 text-xs' },
          React.createElement(
            'div',
            { className: 'flex items-center gap-2 min-w-0' },
            React.createElement('span', {
              style: { backgroundColor: barColor },
              className: 'w-2.5 h-2.5 rounded-full shrink-0'
            }),
            React.createElement(
              'span',
              { className: 'font-bold text-gray-800 dark:text-gray-100 truncate' },
              d.label
            )
          ),
          React.createElement(
            'div',
            { className: 'flex items-center gap-2 shrink-0' },
            React.createElement(
              'span',
              { className: 'text-[11px] font-semibold text-gray-400' },
              `${sharePct}%`
            ),
            React.createElement(
              'span',
              { className: 'font-black text-gray-900 dark:text-white' },
              formatMoney(d.value)
            )
          )
        ),
        React.createElement(
          'div',
          { className: 'hx-hbar-track' },
          React.createElement('div', {
            className: 'hx-hbar-fill',
            style: { width: `${widthPct}%`, backgroundColor: barColor }
          })
        )
      );
    })
  );
}

function CustomLineChart({ data, accentColor, gradientId, formatMoney, isExpanded }) {
  const strokeColor = accentColor || '#E32636';
  const gradName = gradientId || 'areaGrad';

  const groupedByDate = useMemo(() => {
    const map = {};
    data.forEach((item) => {
      map[item.date] = (map[item.date] || 0) + item.amount;
    });
    return Object.entries(map)
      .sort(([dateA], [dateB]) => parseLocalDate(dateA) - parseLocalDate(dateB))
      .map(([date, amount]) => ({ date: date, amount: amount }));
  }, [data]);

  const width = 460;
  const height = isExpanded ? 190 : 155;
  const padLeft = 14;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(...groupedByDate.map((d) => d.amount), 1);
  const totalPeriod = groupedByDate.reduce((acc, d) => acc + d.amount, 0);
  const avgDaily = groupedByDate.length > 0 ? totalPeriod / groupedByDate.length : 0;
  const peakPoint = groupedByDate.reduce(
    (best, cur) => (cur.amount > best.amount ? cur : best),
    groupedByDate[0] || { date: '', amount: 0 }
  );

  const points = groupedByDate.map((d, i) => {
    const x =
      groupedByDate.length === 1
        ? padLeft + plotW / 2
        : padLeft + (i / (groupedByDate.length - 1)) * plotW;
    const y = padTop + plotH - (d.amount / maxVal) * plotH;
    return { x: x, y: y, date: d.date, amount: d.amount };
  });

  const polyPoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const areaPath =
    points.length > 1
      ? `M ${firstPoint.x},${padTop + plotH} L ${points.map((p) => `${p.x},${p.y}`).join(' L ')} L ${lastPoint.x},${padTop + plotH} Z`
      : '';

  const labelStep = Math.max(1, Math.ceil(points.length / 5));

  return React.createElement(
    'div',
    { className: 'w-full space-y-2.5' },
    React.createElement(
      'div',
      { className: 'flex flex-wrap items-center justify-between gap-2 text-[11px] px-1' },
      React.createElement(
        'span',
        { className: 'text-gray-500 dark:text-gray-400 font-semibold' },
        'Promedio/día: ',
        React.createElement(
          'strong',
          { className: 'text-gray-800 dark:text-gray-100' },
          formatMoney(avgDaily)
        )
      ),
      peakPoint &&
        peakPoint.date &&
        React.createElement(
          'span',
          { className: 'text-gray-500 dark:text-gray-400 font-semibold' },
          `Pico (${peakPoint.date.slice(5)}): `,
          React.createElement(
            'strong',
            { style: { color: strokeColor } },
            formatMoney(peakPoint.amount)
          )
        )
    ),

    React.createElement(
      'svg',
      {
        viewBox: `0 0 ${width} ${height}`,
        className: 'w-full h-auto overflow-visible block'
      },
      React.createElement(
        'defs',
        null,
        React.createElement(
          'linearGradient',
          { id: gradName, x1: '0', y1: '0', x2: '0', y2: '1' },
          React.createElement('stop', {
            offset: '0%',
            stopColor: strokeColor,
            stopOpacity: '0.32'
          }),
          React.createElement('stop', {
            offset: '100%',
            stopColor: strokeColor,
            stopOpacity: '0'
          })
        )
      ),

      [0, 0.5, 1].map((ratio, idx) => {
        const gy = padTop + plotH * ratio;
        return React.createElement('line', {
          key: idx,
          x1: padLeft,
          y1: gy,
          x2: width - padRight,
          y2: gy,
          strokeWidth: idx === 2 ? '1.2' : '1',
          className: idx === 2 ? 'hx-chart-axis' : 'hx-chart-grid'
        });
      }),

      areaPath &&
        React.createElement('path', {
          d: areaPath,
          fill: `url(#${gradName})`
        }),

      points.length > 1 &&
        React.createElement('polyline', {
          fill: 'none',
          stroke: strokeColor,
          strokeWidth: '2.75',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          points: polyPoints
        }),

      points.map((p, idx) => {
        const showLabel =
          idx === 0 || idx === points.length - 1 || idx % labelStep === 0;
        return React.createElement(
          'g',
          { key: p.date },
          React.createElement('circle', {
            cx: p.x,
            cy: p.y,
            r: points.length === 1 ? '5' : '3.5',
            fill: strokeColor,
            stroke: '#ffffff',
            strokeWidth: '1.5'
          }),
          showLabel &&
            React.createElement(
              'text',
              {
                x: p.x,
                y: height - 6,
                fontSize: '9',
                textAnchor: 'middle',
                className: 'hx-chart-label'
              },
              p.date.slice(5)
            )
        );
      })
    )
  );
}

// ============================================================================
// PUNTO DE ENTRADA (MONTAJE EN DOM)
// ============================================================================
const rootElement = document.getElementById('root');
if (rootElement) {
  if (typeof ReactDOM.createRoot === 'function') {
    const root = ReactDOM.createRoot(rootElement);
    root.render(React.createElement(App));
  } else {
    ReactDOM.render(React.createElement(App), rootElement);
  }
}

// ============================================================================
// REGISTRO DE SERVICE WORKER (SOPORTE PWA OFFLINE-FIRST)
// ============================================================================
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((registration) => {
        registration.update().catch(() => {});
      })
      .catch((err) => {
        console.warn('No se pudo registrar el Service Worker:', err);
      });
  });
}
