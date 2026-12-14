# Rúbrica: tareas de un refactor

1. **Tests en verde en cada tarea.** Cada tarea deja pasar todos los tests existentes al terminar, y su `acceptance` lo dice. Una tarea que rompe tests a la espera de otra es `high`.
2. **Pasos pequeños.** Cada tarea es un movimiento (extraer, mover, renombrar, sustituir llamadas…). Una tarea que mezcla varios movimientos o reescribe un módulo entero es `medium`; un «big bang» es `high`.
3. **Cobertura de problemas.** Cada problema `P…` de `analysis` aparece en `requirements` de al menos una tarea. Un problema sin tarea es `high`.
4. **Sin funcionalidad nueva.** Ninguna tarea añade comportamiento que `design` no pide. Si alguna lo hace, `high`.
5. **Orden.** `dependsOn` forma un DAG coherente con el diseño: nada usa lo que una tarea posterior crea. Un orden imposible es `high`.
