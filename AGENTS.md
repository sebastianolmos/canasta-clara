# Guía de desarrollo

Canasta Clara ayuda a comparar canastas en Chile. Lee README.md, docs/architecture.md y docs/algorithms.md antes de modificar contratos del dominio. Para datos consulta data/README.md.

- Trabaja por incrementos verificables. Antes de cambiar un algoritmo identifica un ejemplo con resultado esperado y un caso límite.
- Mantén los cálculos en Python puro, independientes de FastAPI, PostgreSQL y la red. Usa TypeScript para la interfaz y español de Chile para los textos.
- Usa CLP enteros, gramos, mililitros o unidades. Conserva el formato de venta y las cantidades solicitadas. Un dato ausente nunca equivale a cero.
- Mantén fuente, período y zona visibles. Una referencia de mercado no determina el precio de una marca. Los precios personales permanecen en el dispositivo.
- Las sustituciones entre alimentos requieren autorización del usuario. No elimines necesidades para cumplir el presupuesto.
- Mantén credenciales, conversaciones, datos personales y notas temporales fuera de Git. Documenta propósito, comportamiento y límites con lenguaje de producto.
- Evita dependencias y abstracciones sin una necesidad concreta. No edites a mano los resultados del importador. Revisa el resumen y el diff al regenerarlos.
- Ejecuta `python -m unittest discover -s tests`. Si cambias la carga, prueba también con PostgreSQL vacío. No uses servicios de producción para pruebas.
- Actualiza el README y su sección Uso de IA cuando cambie el alcance real. Distingue diseño, implementación y validación. Informa qué pruebas ejecutaste y qué falta verificar.
