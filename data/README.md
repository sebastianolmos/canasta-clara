# Datos de referencia

## Procedencia

- [Precios al consumidor de ODEPA](https://datos.odepa.gob.cl/dataset/precios-consumidor), Chile, archivos 2024, 2025 y 2026. Licencia declarada Creative Commons Attribution (CC BY). Se seleccionaron precios, normalizaron formatos, separaron mercados y presentaciones y redondearon promedios a pesos. Los hashes SHA-256 de los CSV de entrada están en summary.json.
- [Poore y Nemecek (2018), procesado por Our World in Data](https://ourworldindata.org/grapher/ghg-per-kg-poore). Factores globales de emisiones por kg, asociados por categoría con reglas visibles en scripts/prepare.py. Consultar la atribución y condiciones de la fuente original para su reutilización. Sin medición específica por marca, comercio o productor chileno.

## Muestra incluida

La carga predeterminada utiliza únicamente [sample.json](sample.json). Incluye 44 presentaciones con mínimos, máximos y promedios de feria y supermercado en RM Centro del 7 al 11 de diciembre de 2026. Funciona sin descargar el histórico.

## Histórico opcional

Los archivos completos se generan localmente y se excluyen de Git. El corte de referencia procesado el 15 de diciembre de 2026 contiene los siguientes datos.

983.191 observaciones válidas, 154 semanas entre el 1 de enero de 2024 y la semana del 7 de diciembre de 2026. ODEPA cubre Arica y Parinacota, Coquimbo, Valparaíso, Metropolitana, Maule, Ñuble, Biobío, La Araucanía y Los Lagos. Las combinaciones de canal, semana y sector varían. Una fila de quinoa de 2024 tiene promedio 8497,50 inferior al mínimo publicado 8498. Se excluyó antes de redondear. summary.json conserva los valores.

- markets.csv contiene 149 combinaciones de región, sector y canal.
- products.csv contiene 429 presentaciones con 156 nombres base extraídos del texto. Estos conteos incluyen variedades, cortes y formatos. La selección de sustitutos se valida aparte.
- prices.csv.gz contiene los precios mínimos, máximos y medios en CLP por mercado, presentación y semana.

amount es la cantidad cotizada en g, ml o unidades. pack es el múltiplo de venta, con cero para cantidades fraccionables. Un saco de 25 kg cotizado por kilo tiene amount 1000 y pack 25000. Nunca interpretar el precio unitario como el del saco.

Hay 188 presentaciones con factor ambiental. El resto se deja en blanco, incluyendo alimentos vendidos por unidad o volumen sin masa comprobada. Las categorías amplias son aproximaciones. La coincidencia de factor no implica equivalencia alimentaria.

## Reproducir o actualizar

La carga del corte incluido no requiere descargar fuentes. Para generar otro corte en una copia de trabajo con Python 3.11+:

```sh
python -m pip install "requests>=2.32,<3"
python scripts/prepare.py --download
python -m unittest discover -s tests
```

El modo de descarga obtiene los archivos anuales vigentes y puede cambiar el resultado. Revisa diferencias, cobertura, atribución y filas rechazadas antes de publicar. Con entradas locales usa `python scripts/prepare.py --raw RUTA` con odepa-2024.csv, odepa-2025.csv, odepa-2026.csv y factores.json. Los archivos originales quedan fuera de Git. Ejecuta `python scripts/sample.py` solo para regenerar la muestra versionada a partir del histórico.

## PostgreSQL

Con [Docker Compose](../README.md) la carga es automática. El modo `full` requiere `markets.csv`, `products.csv`, `prices.csv.gz` y `summary.json` en este directorio antes del primer arranque. Usa un volumen independiente por conjunto.

Para una base vacía independiente, usa `python scripts/load.py` para la muestra o `python scripts/load.py --full` para el histórico preparado. Ambos admiten `--container NOMBRE` para Docker. El histórico es opcional y su prueba se omite cuando está ausente.

Fuera de Docker configura las variables estándar PGHOST, PGPORT, PGDATABASE, PGUSER y la autenticación de libpq con psql instalado. Ejecuta `python scripts/load.py` solo en el destino previsto. El proceso crea tablas nuevas en catalog y carga por COPY dentro de una transacción. Falla si ya existen tablas homónimas y no reemplaza datos. La actualización de una instalación existente requiere una migración separada. En servicios administrados usa SSL y mantén el esquema fuera de las APIs públicas.

El esquema opcional `community` para precios colaborativos por código de barras se gestiona aparte con `python scripts/migrate_community.py up --create-role` (y se revierte con `python scripts/migrate_community.py down --drop-role`), creando el rol restringido `community_app` sin permisos sobre `catalog` ni modificación del rol `reader`.

### Base administrada

Usa una base dedicada vacía y un rol de carga con permisos para crear esquemas y roles. Comprueba el destino con `psql -X -c "\conninfo"`. En Supabase usa la [conexión directa o el pooler de sesión](https://supabase.com/docs/guides/database/connecting-to-postgres) en el puerto 5432. Configura `PGSSLMODE=verify-full` y `PGSSLROOTCERT` con la ruta al [certificado de la CA](https://supabase.com/docs/guides/platform/ssl-enforcement). Guarda la contraseña en el archivo de contraseñas de libpq fuera del repositorio.

1. Ejecuta `python scripts/load.py --full --create-reader`. La transacción comprueba precios, semanas, mercados y presentaciones contra `summary.json`. Si ya existe el rol global `reader` o alguna tabla de destino, la operación falla sin reemplazarlos.
2. Tras el COMMIT, abre `psql -X`, asigna una contraseña exclusiva con `\password reader` y ejecuta `ALTER ROLE reader LOGIN;`. El rol nace sin acceso de inicio de sesión y solo recibe USAGE del esquema y SELECT de las tres tablas. Sus consultas tienen un límite predeterminado de diez segundos.
3. Conecta como lector y verifica `SELECT count(*) FROM catalog.prices;` y `SELECT has_table_privilege('catalog.prices', 'UPDATE');`. Para el corte de referencia se esperan 983191 y false.
4. Configura únicamente en el servidor `DATABASE_URL` con el lector, el prefijo `postgresql+psycopg://`, credenciales codificadas para URL y los parámetros `sslmode=verify-full` y `sslrootcert` apuntando a la CA instalada en el servidor. El pooler de sesión usa el usuario `reader.<project-ref>`. Mantén el esquema fuera de los esquemas expuestos por la Data API.
