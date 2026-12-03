# Registro de la pausa

La partida de prueba se pausó en el turno 9150 y se detuvo el monitor. Al retomar
el 28 de noviembre, ese perfil y el servidor anterior ya se habían cerrado. Captura de pausa ·
Registro hasta la pausa

Los tres objetivos de interfaz y las cuatro regresiones headless quedaron
verificados. La primera corrida tuvo un aviso automático de derrota por
conquista. Se cerró ese perfil antes de pulsar **Quit and View Summary**.
[Informe y capturas](EVIDENCIA.md)

La segunda corrida perdió a la última trabajadora en combate tras
desmantelar la Etxe y el centro cívico con la interfaz. La población quedó
en 0/25 y el juego seguía activo, sin diálogo de conquista, al pausar.
El replay guarda las dos órdenes `delete-entities` y el movimiento de la
última trabajadora. El log de navegador también mostró la ausencia del
actor galo `units/gauls/cavalry_swordsman_b_m.xml` en esa fase. Su relación
con la falta del aviso de conquista queda sin confirmar.

Se abrió una nueva partida desde el menú para verificar la derrota por
conquista y el resumen. [Resultado de la reanudación](EVIDENCIA.md)
