# Canasta Clara

Compara precios promedio de alimentos en Chile por presentación y canal de venta. La primera vista muestra 44 presentaciones y 88 precios de ODEPA para feria libre y supermercado en el sector Centro de la Región Metropolitana, del 7 al 11 de diciembre de 2026. Los promedios históricos pueden diferir de los precios y la disponibilidad de cada local.

## Inicio rápido

Necesitas Docker con Compose y contenedores Linux, con los puertos 5173 y 8000 libres. Desde la raíz del repositorio ejecuta

```sh
docker compose up --build
```

La primera compilación requiere internet para descargar imágenes y dependencias. Los datos vienen en [sample.json](data/sample.json). No necesitas crear un archivo de configuración, instalar Python o Node en tu equipo ni tener cuentas externas.

Abre [Canasta Clara](http://localhost:5173) cuando arranque el servicio web. Busca «Papa» con el buscador del navegador. La variedad Asterix de primera cuesta en promedio $1.100 por kilo en feria y $2.153 en supermercado.

| Dirección | Resultado esperado |
| --- | --- |
| [Estado](http://localhost:8000/api/health) | `{"status":"ok"}` con acceso al catálogo |
| [Catálogo](http://localhost:8000/api/catalog) | Zona, período, fuente y 44 registros en `items` |
| [Swagger UI](http://localhost:8000/docs) | Consulta y ejecución de ambos endpoints |
| [OpenAPI](http://localhost:8000/openapi.json) | Esquema de la API |

Usa Ctrl+C para detener los servicios en primer plano. Para trabajar en segundo plano y comprobar la persistencia, ejecuta

```sh
docker compose up -d --wait
docker compose ps
docker compose exec db psql -U postgres -c "SELECT (SELECT count(*) FROM catalog.products) AS products, count(*) AS prices FROM catalog.prices"
docker compose down
docker compose up -d --wait
docker compose exec db psql -U postgres -c "SELECT (SELECT count(*) FROM catalog.products) AS products, count(*) AS prices FROM catalog.prices"
```

Los tres servicios deben aparecer como saludables y ambas consultas deben devolver 44 y 88. El volumen de PostgreSQL se conserva al ejecutar `down`. **La opción `down -v` elimina los datos del proyecto**. Si falla la carga inicial revisa `docker compose logs db`, corrige la causa y usa un volumen nuevo.

## Configuración e histórico opcional

[.env.example](.env.example) documenta las opciones. Compose usa valores locales de desarrollo y mantiene PostgreSQL dentro de su red. Usa el nombre de host `localhost` en el navegador para coincidir con el origen permitido.

| Variable | Uso |
| --- | --- |
| `CATALOG_MODE` | `sample` por defecto o `full` al crear un volumen |
| `WEB_ORIGIN` | Origen del sitio permitido por la API, por defecto `http://localhost:5173` |
| `VITE_API_URL` | URL pública de la API sin barra final, por defecto `http://localhost:8000`. Recompila el sitio tras cambiarla |
| `DATABASE_URL` | Conexión privada de FastAPI mediante `postgresql+psycopg://`. Compose la fija en su base local |
| `PORT` | Puerto del contenedor independiente de la API, por defecto 8000 |

Para usar el histórico, comprueba primero que tengas los [archivos preparados](data/README.md). Detén el proyecto de muestra con `docker compose down`. Crea un archivo local `.env.history` con una línea `CATALOG_MODE=full` y ejecuta

```sh
docker compose --env-file .env.history -p canasta-history up --build -d --wait
docker compose --env-file .env.history -p canasta-history exec db psql -U postgres -c "SELECT count(*) FROM catalog.prices"
```

El corte de referencia tiene 983.191 precios. La carga puede tardar varios minutos. La vista sigue mostrando la misma semana de RM Centro. Cambiar el modo sobre un volumen inicializado conserva los datos anteriores. Para volver a la muestra ejecuta `docker compose --env-file .env.history -p canasta-history down` y luego el comando de inicio rápido.

## Pruebas y desarrollo

Para ejecutar Ruff y pytest con una muestra aislada, sin publicar puertos, usa

```sh
docker compose -p canasta-tests run --build --rm test
docker compose -p canasta-tests down
```

La imagen de pruebas incluye solo la muestra. La prueba opcional de integridad del histórico se ejecuta si los archivos están presentes al correr `python -m unittest discover -s tests` en la raíz con Python 3.11 o superior.

Para iterar sobre la interfaz con Node 24 y la API local, detén el servicio web antes de iniciar Vite.

```sh
docker compose stop web
docker compose up -d --wait api
cd frontend
npm ci
npm run lint
npm run build
npm run dev
```

El build valida TypeScript y genera `frontend/dist`. GitHub Actions construye las imágenes, verifica HTTP, ejecuta las pruebas y repite la comprobación de datos después de recrear los contenedores.

## Decisiones y alcance

- [Arquitectura, separación de servicios y privacidad](docs/architecture.md)
- [Modelo de optimización propuesto y ejemplos](docs/algorithms.md)
- [Fuentes, atribución, preparación y controles](data/README.md)

El catálogo es de solo lectura. La selección de otras zonas, las listas personales y la optimización están pendientes.

## Uso de IA

Se utilizó OpenAI Codex para explorar fuentes públicas y alternativas de diseño, preparar scripts de transformación y carga, implementar la API, la interfaz y la infraestructura, y redactar documentación y pruebas. Las verificaciones locales asistidas incluyeron PostgreSQL en Docker, consultas HTTP, compilación y revisión de la interfaz en Chrome a distintos anchos. El despliegue en servicios externos queda pendiente.
