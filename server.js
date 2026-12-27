// Aportes FAMUSPIN: servidor de la app de gastos compartidos.
// Sirve la página y una API simple. Los datos se guardan en Postgres (DATABASE_URL).
// El código de acceso compartido se configura como variable de entorno CODIGO_ACCESO.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import pg from "pg";

const PORT = process.env.PORT || 3000;
const CODIGO = process.env.CODIGO_ACCESO || "";
const DB_URL = process.env.DATABASE_URL || "";
const pool = DB_URL ? new pg.Pool({ connectionString: DB_URL, max: 5 }) : null;
if (!pool) console.error("Falta DATABASE_URL");

const SOCIOS = [
  { id: "maximo", n: "Máximo", a: 102000, c: "#ff4f00" },
  { id: "diego", n: "Diego", a: 70000, c: "#2f6fdf" },
  { id: "nadina", n: "Nadina", a: 40000, c: "#1f9e7a" },
  { id: "fernando", n: "Fernando", a: 40000, c: "#b04fd1" },
  { id: "sergio", n: "Sergio", a: 28000, c: "#c99a00" }
];
const IDS = SOCIOS.map(s => s.id);
const ID_OK = /^[a-z0-9-]{8,64}$/i;

if (pool) await pool.query(`
  create table if not exists gastos (id text primary key, data jsonb not null, actualizado timestamptz not null default now());
  create table if not exists fotos (id text primary key, tipo text not null, datos bytea not null, creado timestamptz not null default now());
  create table if not exists semillas (id text primary key, aplicada timestamptz not null default now());
`);

// Gastos iniciales que se cargan una sola vez (si después se borran, no vuelven).
const SEMILLAS = [
  { id: "anticipo-sociedad", data: { pagador: "maximo", concepto: "Anticipo de la sociedad", categoria: "Trámites, sociedad y escribano",
    fecha: "2026-12-23", moneda: "ARS", monto: 2200000, tc: 1705, tipo: "Oficial", nota: "Dólar venta 1705", usd: 1290.32,
    fotoId: null, autor: "Claude", creado: 1798000000000 } }
];
if (pool) for (const sem of SEMILLAS) {
  const r = await pool.query("insert into semillas (id) values ($1) on conflict do nothing", [sem.id]);
  if (r.rowCount) await pool.query("insert into gastos (id, data) values ($1, $2) on conflict do nothing", [sem.id, sem.data]);
}

const hash = s => createHash("sha256").update(String(s)).digest();
const codigoOk = dado => CODIGO !== "" && timingSafeEqual(hash(dado), hash(CODIGO));
const str = (v, n) => String(v ?? "").slice(0, n);
const num = v => { const x = Number(v); return Number.isFinite(x) ? x : null; };

function limpiar(b, previo) {
  const monto = num(b.monto), tc = num(b.tc);
  if (!IDS.includes(b.pagador)) throw new Error("Socio inválido");
  if (!["ARS", "USD"].includes(b.moneda)) throw new Error("Moneda inválida");
  if (!(monto > 0)) throw new Error("Monto inválido");
  if (b.moneda === "ARS" && !(tc > 0)) throw new Error("Falta el dólar del día");
  const concepto = str(b.concepto, 140).trim();
  if (!concepto) throw new Error("Falta qué se compró");
  return {
    pagador: b.pagador, concepto, categoria: str(b.categoria, 60),
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(b.fecha) ? b.fecha : new Date().toISOString().slice(0, 10),
    moneda: b.moneda, monto, tc: tc > 0 ? tc : null, tipo: str(b.tipo, 20), nota: str(b.nota, 500),
    usd: Math.round((b.moneda === "USD" ? monto : monto / tc) * 100) / 100,
    fotoId: b.fotoId && ID_OK.test(b.fotoId) ? b.fotoId : null,
    autor: str(previo?.autor || b.autor, 40), creado: previo?.creado || Date.now(),
    ...(previo ? { editado: Date.now(), editadoPor: str(b.autor, 40) } : {})
  };
}

const send = (res, status, body, type = "application/json; charset=utf-8") => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
};
async function leerCuerpo(req, max) {
  const partes = []; let total = 0;
  for await (const c of req) { total += c.length; if (total > max) throw new Error("Muy grande"); partes.push(c); }
  return Buffer.concat(partes);
}

let pagina = await readFile(new URL("./public/index.html", import.meta.url));

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" });
      return res.end(pagina);
    }
    if (url.pathname === "/salud") return send(res, 200, { ok: true });
    if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "No encontrado" });

    if (!CODIGO) return send(res, 500, { error: "Falta configurar CODIGO_ACCESO" });
    if (!pool) return send(res, 500, { error: "Falta configurar DATABASE_URL" });
    if (!codigoOk(req.headers["x-codigo"] || "")) return send(res, 401, { error: "Código incorrecto" });
    const ruta = url.pathname.slice(5);

    if (ruta === "socios" && req.method === "GET") return send(res, 200, SOCIOS);
    if (ruta === "gastos" && req.method === "GET") {
      const r = await pool.query("select id, data from gastos");
      return send(res, 200, r.rows.map(x => ({ id: x.id, ...x.data })));
    }
    if (ruta === "gastos" && req.method === "POST") {
      const b = JSON.parse((await leerCuerpo(req, 100_000)).toString("utf8") || "{}");
      const id = b.id && ID_OK.test(b.id) ? b.id : randomUUID();
      const previo = b.id ? (await pool.query("select data from gastos where id=$1", [id])).rows[0]?.data : null;
      const data = limpiar(b, previo);
      await pool.query("insert into gastos (id, data) values ($1, $2) on conflict (id) do update set data=excluded.data, actualizado=now()", [id, data]);
      return send(res, 200, { id });
    }
    if (ruta === "gastos" && req.method === "DELETE") {
      const id = url.searchParams.get("id") || "";
      if (!ID_OK.test(id)) return send(res, 400, { error: "id inválido" });
      await pool.query("delete from gastos where id=$1", [id]);
      return send(res, 200, { ok: true });
    }
    if (ruta === "foto" && req.method === "POST") {
      const tipo = req.headers["content-type"] || "";
      if (!/^image\/(jpeg|png|webp)$/.test(tipo)) return send(res, 400, { error: "Solo fotos" });
      const datos = await leerCuerpo(req, 4_000_000);
      const id = randomUUID();
      await pool.query("insert into fotos (id, tipo, datos) values ($1, $2, $3)", [id, tipo, datos]);
      return send(res, 200, { id });
    }
    if (ruta === "foto" && req.method === "GET") {
      const id = url.searchParams.get("id") || "";
      if (!ID_OK.test(id)) return send(res, 400, { error: "id inválido" });
      const r = (await pool.query("select tipo, datos from fotos where id=$1", [id])).rows[0];
      if (!r) return send(res, 404, { error: "No existe" });
      res.writeHead(200, { "content-type": r.tipo, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
      return res.end(r.datos);
    }
    return send(res, 404, { error: "No encontrado" });
  } catch (e) {
    console.error(e);
    return send(res, 400, { error: e instanceof SyntaxError ? "Datos inválidos" : (e.message || "Error") });
  }
}).listen(PORT, () => console.log("Aportes FAMUSPIN en el puerto " + PORT));
