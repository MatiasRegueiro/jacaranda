# Registro de cambios

Lo que cambió en Jacarandá, lo más nuevo primero. Qué está probado y qué no,
en [README → Qué está probado](README.md#qué-está-probado).

## 1 de enero de 2027

### Corregido

- Si salía una versión nueva justo al abrir una página, podía mezclarse el
  código nuevo con la página vieja. El de antes ahora queda guardado hasta la
  próxima vez que se abre.

### Agregado

- `CLAUDE.md`: la guía para trabajar en el proyecto.

## 31 de diciembre de 2026

Revisión completa, función por función, también en el motor de Safari.

### Corregido

- **Mapa**: después de tocar «Mapa» cuando ya estaba elegido, o de volver con
  Atrás, las capas quedaban marcadas pero no aparecían hasta recargar.
- **Mapa**: a veces, al cargar, no se dibujaban los límites de los barrios
  elegidos. Pasaba si llegaba una lista más nueva mientras el mapa se estaba
  preparando. Y si los límites no se pueden leer, ahora se piden de nuevo.
- **Safari**: al descartar un departamento, la lista saltaba.
- **Safari**: al volver con Atrás, la lista empezaba arriba de todo en lugar
  de donde estaba.
- **Sin conexión al abrir**: decía que no se pudo leer y no había cómo seguir
  (instalada como aplicación no hay botón de recargar). Ahora está «Probar de
  nuevo» y, si vuelve internet, prueba sola.
- En el celular, si se pasaba una foto antes de que la ficha terminara de
  cargar, el contador volvía a «1 de…».
- Un toque que empezaba mientras la pantalla estaba cambiando y se soltaba
  después se perdía.
- **Firefox**: en los filtros, una columna quedaba pegada al pie.
- Después de publicar, Ajustes, Crédito y las demás se veían viejas la primera
  vez que se abrían, sin avisar. Ahora se ponen al día solas cuando se abre
  cualquiera de ellas y, si no llegaron a tiempo, lo avisan (antes, solo el
  buscador, y otro aviso lo podía tapar).
- La cantidad de departamentos podía quedar vieja si la ventana estaba tapada.
- Un fundido entre páginas que se corta ya no figura como error en el
  diagnóstico.
- Accesibilidad: el botón de Favoritos tiene nombre en el celular; el borde
  del mapa dice su ancho; los mapas de barrios no repiten 48 enlaces sin
  nombre; los grupos de filtros son títulos también en el celular; la tabla
  de la evolución se desliza con el teclado.

### Agregado

- Al cambiar la contraseña, avisa que si alguien sabía la anterior hay que
  cambiar también el token.
- Pruebas de lo que no tenía: buscar novedades de principio a fin, conectar
  Zonaprop, la copia de la base, los parecidos, los gastos y el crédito desde
  la ficha, los jacarandás, las diez capas del mapa, cada orden de la lista y
  cada filtro.
- Las pruebas de la página corren también en los motores de Safari y de
  Firefox (`JACARANDA_MOTOR`).
- La licencia de las tipografías (`docs/fuentes/OFL.txt`) y este registro.

## 30 de diciembre de 2026

- Argenprop: lo que está en pozo figura en pozo y con su fecha de entrega.
- Los avisos repetidos de distintos portales se juntan mejor, y se separaron
  unos 250 grupos que mezclaban departamentos distintos.
- Se leen más características (gas, cocina separada, bicicletero, mascotas,
  baulera, horno) y la terraza, el patio y el jardín solo si son propios.
- Los botones que nombra un texto se dibujan como botones.
- Actualizada `minimatch` por un aviso de seguridad.
