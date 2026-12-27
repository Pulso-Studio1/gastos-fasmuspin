# Aportes FAMUSPIN

App para que los socios carguen lo que van pagando y se reparta según sus porcentajes, hasta llegar a los US$ 280.000.

## Cómo funciona
- `server.js`: servidor Node que muestra la página y guarda los gastos en Postgres.
- `public/index.html`: la página (se usa desde el celular o la compu).
- Cada socio entra con un código de acceso compartido y su nombre.

## Variables de entorno
- `DATABASE_URL`: conexión a Postgres (Render la completa sola con `render.yaml`).
- `CODIGO_ACCESO`: el código que usan los socios para entrar. Se carga en Render, nunca en el repositorio.

## Subir a Render
1. En Render: New > Blueprint, y elegir este repositorio.
2. Cuando lo pida, escribir el `CODIGO_ACCESO`.
3. Render crea la web y la base de datos.

Ojo: la base gratis de Render se borra a los 30 días (más 14 de gracia) si no se pasa a un plan pago.
