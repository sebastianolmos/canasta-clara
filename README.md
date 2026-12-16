# Canasta Clara

Planificador de compras para Chile. El objetivo es comparar precios por zona y canal, ajustar una canasta al presupuesto y explicar el impacto ambiental estimado de las alternativas.

**Estado actual.** Está disponible el catálogo histórico con un importador para PostgreSQL y una muestra de comparación. La API, el optimizador y la interfaz están en diseño.

## Explorar sin instalar servicios

Abre [la muestra de 44 pares](data/sample.json). Compara precios promedio de supermercado y feria libre en el sector Centro de la Región Metropolitana durante la semana del 7 de diciembre de 2026.

## Cargar el catálogo local

Con Python 3.11+ y Docker en ejecución, desde la raíz del repositorio, crea una base de prueba aislada y sin puertos publicados.

```sh
docker run --rm -d --network none --name canasta-demo -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine
docker exec canasta-demo pg_isready -U postgres
```

Cuando PostgreSQL acepte conexiones, ejecuta la carga una vez. Por defecto se importan 44 presentaciones y 88 precios de la muestra sin consultar fuentes externas.

```sh
python scripts/load.py --container canasta-demo
docker exec canasta-demo psql -U postgres -c "SELECT * FROM catalog.products ORDER BY id LIMIT 5"
python -m unittest discover -s tests
```

Al terminar, `docker stop canasta-demo` elimina esa instancia temporal y sus datos. Esta configuración aislada se usa solo para inspección local. Para otra base vacía, consulta [la guía de datos](data/README.md).

## Decisiones y alcance

- [Arquitectura y privacidad](docs/architecture.md)
- [Modelo de optimización y ejemplos](docs/algorithms.md)
- [Fuentes, atribución, preparación y controles](data/README.md)

Los promedios son históricos. No garantizan precios ni disponibilidad en una tienda particular. El [histórico opcional](data/README.md) cubre nueve regiones y la cobertura varía por fecha y canal.

## Uso de IA

Se utilizó OpenAI Codex para explorar fuentes públicas, contrastar cobertura y alternativas de diseño, preparar scripts de transformación y carga, redactar documentación y realizar comprobaciones locales. Los criterios de producto incluyen precios personales en el dispositivo y una preferencia explícita por ferias. La metodología distingue precios observados y huellas de referencia por categoría.
