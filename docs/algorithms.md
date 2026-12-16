# Modelo de decisión

## Equivalencia y precio

Cada necesidad define cantidad, unidad y alternativas permitidas. Por defecto conservar la descripción y presentación. Comparar canales de la misma semana, región y sector. Los cambios entre alimentos requieren aceptación explícita. Un producto bloqueado conserva su alternativa original.

En productos a granel, coste = cantidad × precio / cantidad cotizada. Para paquetes, redondear la cantidad hacia arriba al siguiente múltiplo del paquete antes de calcular el coste. Redondear por línea al peso más cercano, con mitades hacia arriba. No convertir masa en volumen sin una equivalencia documentada.

## Indicadores

La única sustitución entre alimentos es bidireccional entre manzana Fuji royal y plátano sin variedad especificada, ambos de primera por kilo. Se activa por línea con `allow_fruit_swap`. Es una preferencia de compra de fruta, sin equivalencia nutricional implícita. El bloqueo `locked` prevalece y fija también el canal.

- Economía. Para alternativas con coste positivo y cantidades satisfechas, usar 100 × coste mínimo del grupo / coste de la alternativa.
- Ambiente. Multiplicar masa comprada en kg por el factor global de la categoría. Para alternativas comparables con factor positivo, usar 100 × impacto mínimo del grupo / impacto de la alternativa. El canal por sí solo no cambia las emisiones del alimento.
- Preferencia social. Si el usuario prioriza ferias, el indicador de afinidad vale 100 en feria libre y 0 en los otros canales conocidos. Mide el cumplimiento de una preferencia, sin inferir trato laboral, origen o certificaciones. Reportar por separado el porcentaje de gasto en feria.

La utilidad combina los tres indicadores con pesos no negativos elegidos por el usuario. Comparar sobre dimensiones conocidas por todas las alternativas del mismo grupo y renormalizar sus pesos. Si no queda peso positivo, conservar la alternativa original o pedir otra preferencia. Informar siempre la cobertura. Mantener los productos sin precio fuera del cálculo presupuestario hasta solicitar su precio o una exclusión explícita.

Menor precio, Menor huella y Preferir feria libre asignan el 100 % a su indicador respectivo. Equilibrado combina 50 % economía, 30 % ambiente y 20 % afinidad por feria. Cuando una línea tiene alguna alternativa sin factor ambiental, Equilibrado aplica los pesos relativos 50/70 y 20/70 a economía y afinidad por feria.

## Mochila de elección múltiple

Los pesos enteros de 0 a 100 son relativos. Por defecto solo cuenta economía. La utilidad ponderada de cada línea se guarda en `score` de 0 a 1.000.000, redondeada al entero más cercano con empate al par. Si solo se pondera ambiente y falta algún factor, se fija la opción original de esa línea. El mínimo informado respeta esa restricción.

Seleccionar exactamente una alternativa por necesidad para maximizar la suma de utilidades bajo el presupuesto. Aplicar programación dinámica por grupos. Descartar un estado solo si otro con las mismas posibilidades futuras cuesta igual o menos y ofrece igual o mayor utilidad. En empates preferir menor coste, luego menos cambios y finalmente un orden estable. Limitar tamaño y medir el peor caso antes de exponer el cálculo.

Ante inviabilidad, informar el mínimo necesario y el faltante. Nunca retirar productos sin autorización. Verificar contra enumeración exhaustiva en instancias pequeñas.

Para un mismo coste se conserva el mejor estado. Al recorrer costes ascendentes se guardan solo mejoras estrictas de utilidad. Primero se enumera el original y luego los candidatos en orden de catálogo. Con F estados y A alternativas, cada grupo genera hasta F × A transiciones y ordena los costes distintos. El número de estados puede crecer exponencialmente. El límite acumulado es de 32.768 transiciones por solicitud. En una medición local con Python 3.13, 14 grupos con dos opciones y mejoras proporcionales a costes adicionales de potencias de dos conservaron 16.384 estados en 0,16 s. Una ejecución separada con tracemalloc registró un pico de 7,25 MB. El grupo 15 excede el límite. El consumo depende de las alternativas y la longitud de las rutas.

## Resultados y ejemplo de aceptación

Ahorro = total original − total propuesto. Dividir por el original para obtener el porcentaje si es positivo. Una diferencia negativa indica coste adicional. Comparar emisiones sobre el mismo conjunto cubierto, indicar la cobertura y excluir desplazamientos.

RM Centro, semana del 7 de diciembre de 2026. Una compra de 1 kg de papa Asterix primera, tomate larga vida primera y manzana Fuji Royal primera por alimento suma $6.779 en supermercado y $4.250 en feria. Ahorro estimado de $2.529, sin cambio de huella alimentaria. Si se admite plátano primera en lugar de manzana, el mínimo baja a $4.050 y la huella de esa canasta pasa de 2,98 a 3,41 kg CO₂e. Con $4.000 faltan $50.

Con la sustitución autorizada y $4.300 disponibles, Menor precio elige el plátano de feria ($1.450 por kg) y Equilibrado elige la manzana de feria ($1.650 por kg). En una escala de 0 a 100, la manzana obtiene 50 × 1.450 / 1.650 + 30 + 20 ≈ 93,94. El plátano obtiene 50 + 30 × 0,43 / 0,86 + 20 = 85. Los totales son $4.050 y $4.250 respectivamente.

## Ranking por línea y elección individual

Cada ranking reutiliza el puntaje de la mochila. A igual puntaje va primero el menor costo. Si ambos coinciden, se conserva el orden original del grupo. El ranking indica qué opciones destacan según el perfil y muestra diferencias frente a la referencia original de la línea. Para calcular el saldo de un cambio individual se conserva el costo original de las demás líneas. Para estimar el mínimo de la canasta con esa opción se suma el menor costo permitido de cada una de las demás líneas.

Con $4.100 y Menor huella, la manzana de feria encabeza su ranking por huella y costo en el empate ambiental. Fijarla eleva el mínimo a $4.250 y deja un faltante de $150. Sin esa elección, la mochila propone el plátano de feria y un total de $4.050. Al fijar una opción se conserva su puntaje y se vuelve a resolver la mochila con un único candidato para esa línea.

## Orientación estacional

La planificación temporal compara períodos equivalentes de años anteriores para una misma presentación, unidad, zona y canal usando las observaciones hasta el lunes consultado, con un máximo de 260 semanas (alrededor de cinco ciclos anuales). Cada lunes se agrupa por su año y semana ISO, lo que garantiza a lo sumo una observación anual por semana equivalente. Las medianas se calculan en CLP enteros, redondeando mitades hacia arriba.

Una semana equivalente es comparable solo si reúne observaciones en al menos dos años distintos. Para emitir orientación se exigen al menos 12 semanas comparables en el ciclo anual y al menos dos años con un mínimo de ocho semanas observadas cada uno. Si no se alcanza esa cobertura, el resultado es `insufficient_data` y no sugiere otra fecha ni postergar la compra.

Con cobertura suficiente, la mediana anual de referencia es la mediana de las medianas semanales comparables. Una semana comparable destaca como patrón estacional repetido cuando su mediana multianual es al menos un 10 % menor que la mediana anual de referencia y, además, el precio observado en esa semana estuvo al menos un 10 % bajo la mediana de su propio año en dos o más años. Esta doble condición evita confundir inflación acumulada con estacionalidad cuando el año en curso está incompleto. Las semanas calificadas se ordenan por menor mediana, mayor número de observaciones anuales y semana ISO ascendente, devolviendo hasta cuatro semanas (`seasonal_pattern`). Si ninguna semana cumple ambas condiciones, se informa `no_relevant_difference`.

En RM Centro al 7 de diciembre de 2026 sobre el histórico 2024–2026, el limón de primera amarillo por kilo en feria libre reúne 149 observaciones y 51 semanas comparables con mediana anual de $820, y destaca en invierno desde la semana 32 con mediana de $533 (−35 %, observada en 2024, 2025 y 2026). El tomate larga vida de primera por kilo muestra patrón estacional en feria libre (mediana anual de $1.300 y semana 8 con mediana de $1.000, −23 %), mientras en supermercado mantiene 52 semanas comparables con mediana anual de $1.967 sin diferencias estacionales relevantes. El damasco Modesto de primera en feria libre registra 10 observaciones y una sola semana comparable, por lo que informa cobertura insuficiente.

## Mediana y cobertura colaborativa

Para productos consultados por código de barras, las observaciones voluntarias se agrupan en Python puro (`backend/community.py`) por código, región y clave canónica de presentación. Las escrituras equivalentes de masa, volumen o unidades (`200 g`, `200g`, `200 gr`, `0,2 kg`) convergen en `g:200`, mientras que los formatos múltiples (`6 × 200 g`) conservan una clave distinta (`6x:g:200`) para no mezclar envases individuales con paquetes.

Dentro de la ventana móvil inclusiva de 30 días (`[hoy − 30 días, hoy]`), se descartan observaciones con estado `rejected` y se conserva a lo sumo un reporte por `reporter_hash` en cada grupo (el más reciente por fecha observada y marca de registro). Solo se publica un resumen cuando el grupo reúne al menos cinco `reporter_hash` distintos. La mediana usa enteros en CLP con redondeo mitad hacia arriba, y el rango central corresponde a las medianas de las mitades inferior y superior ordenadas (`Q1` y `Q3`). Por ejemplo, para `[1890, 1990, 1990, 2000, 2090, 2190, 15000]` la mediana es $2.000 y el rango central es $1.990 – $2.190, amortiguando el valor atípico de $15.000. Las subagrupaciones por tienda o comuna aplican la misma deduplicación y el mismo mínimo de cinco orígenes antes de mostrarse.

## Permisos por variedad

En RM Centro, semana del 7 de diciembre de 2026, el catálogo permite tres pares en ambos sentidos. Fuji royal y plátano sirven como opciones de colación. Fuji royal y Granny Smith cambian la acidez de la manzana. Lane Late y Valencia cambian la variedad de naranja. Todos requieren primera calidad, venta a granel por kilo y permiso por destino. Se conserva el peso, sin asumir equivalencia nutricional. Se rechaza tomate larga vida de segunda como sustituto de primera. La muestra solo ofrece papa Asterix y un formato de huevo. No se habilitan legumbres sin verificar presentación y uso culinario.

La ampliación aumenta las alternativas de cada grupo, manteniendo la poda y el límite de 32.768 transiciones por resolución. El porcentaje en feria usa solo gasto ODEPA. Equilibrado sin cobertura ambiental normaliza precio y canal a 5/7 y 2/7.
