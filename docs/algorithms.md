# Modelo de decisión propuesto

## Equivalencia y precio

Cada necesidad define cantidad, unidad y alternativas permitidas. Por defecto conservar la descripción y presentación. Comparar canales de la misma semana, región y sector. Los cambios entre alimentos requieren aceptación explícita. Un producto bloqueado conserva su alternativa original.

En productos a granel, coste = cantidad × precio / cantidad cotizada. Para paquetes, redondear la cantidad hacia arriba al siguiente múltiplo del paquete antes de calcular el coste. Redondear por línea al peso más cercano, con mitades hacia arriba. No convertir masa en volumen sin una equivalencia documentada.

## Indicadores

- Economía. Para alternativas con coste positivo y cantidades satisfechas, usar 100 × coste mínimo del grupo / coste de la alternativa.
- Ambiente. Multiplicar masa comprada en kg por el factor global de la categoría. Para alternativas comparables con factor positivo, usar 100 × impacto mínimo del grupo / impacto de la alternativa. El canal por sí solo no cambia las emisiones del alimento.
- Preferencia social. Si el usuario prioriza ferias, el indicador de afinidad vale 100 en feria libre y 0 en los otros canales conocidos. Mide el cumplimiento de una preferencia, sin inferir trato laboral, origen o certificaciones. Reportar por separado el porcentaje de gasto en feria.

La utilidad combina los tres indicadores con pesos no negativos elegidos por el usuario. Comparar sobre dimensiones conocidas por todas las alternativas del mismo grupo y renormalizar sus pesos. Si no queda peso positivo, conservar la alternativa original o pedir otra preferencia. Informar siempre la cobertura. Mantener los productos sin precio fuera del cálculo presupuestario hasta solicitar su precio o una exclusión explícita.

## Mochila de elección múltiple

Seleccionar exactamente una alternativa por necesidad para maximizar la suma de utilidades bajo el presupuesto. Aplicar programación dinámica por grupos. Descartar un estado solo si otro con las mismas posibilidades futuras cuesta igual o menos y ofrece igual o mayor utilidad. En empates preferir menor coste, luego menos cambios y finalmente un orden estable. Limitar tamaño y medir el peor caso antes de exponer el cálculo.

Ante inviabilidad, informar el mínimo necesario y el faltante. Nunca retirar productos sin autorización. Verificar contra enumeración exhaustiva en instancias pequeñas.

## Resultados y ejemplo de aceptación

Ahorro = total original − total propuesto. Dividir por el original para obtener el porcentaje si es positivo. Una diferencia negativa indica coste adicional. Comparar emisiones sobre el mismo conjunto cubierto, indicar la cobertura y excluir desplazamientos.

RM Centro, semana del 7 de diciembre de 2026. Una compra de 1 kg de papa Asterix primera, tomate larga vida primera y manzana Fuji Royal primera por alimento suma $6.779 en supermercado y $4.250 en feria. Ahorro estimado de $2.529, sin cambio de huella alimentaria. Si se admite plátano primera en lugar de manzana, el mínimo baja a $4.050 y la huella de esa canasta pasa de 2,98 a 3,41 kg CO₂e. Con $4.000 faltan $50.
