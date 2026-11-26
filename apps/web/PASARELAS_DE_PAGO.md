# Pasarelas de pago para libros

En **Administración → Finanzas → Pasarelas de pago**, una persona con permiso para gestionar libros puede elegir el proveedor para las nuevas compras en línea del colegio. Wompi es el proveedor inicial. Las compras iniciadas se confirman mediante su proveedor original. La selección queda registrada en auditoría.

## Configuración del servidor

1. Aplicar la migración Alembic `73af604e3b1a` con el proceso habitual del ambiente.
2. Mantener la configuración y el webhook existentes de Wompi.
3. Para PayPal, configurar `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` y `PAYMENT_RETURN_ORIGIN` en el entorno de la API. El último valor debe ser el origen del aula, por ejemplo `https://aula.ejemplo.com`, sin barra final. Usar el gestor de secretos del ambiente para la clave privada.
4. Usar `PAYPAL_LIVE=false` con credenciales de sandbox. En producción, confirmar que la cuenta comercial puede recibir y retirar fondos en El Salvador, instalar las credenciales de producción y configurar `PAYPAL_LIVE=true`.
5. Activar PayPal desde el panel. Probar una compra con un alumno de prueba. Tras volver al libro, pulsar **Confirmar pago con PayPal** y verificar que el libro quede disponible. Repetir la confirmación y comprobar que el cargo se registra una sola vez.

Antes de cambiar credenciales o alternar entre sandbox y producción, resolver las órdenes pendientes del ambiente anterior. El panel indica si están presentes los parámetros requeridos. La prueba de compra confirma que las credenciales sirven.

[PayPal Checkout para El Salvador](https://www.paypal.com/sv/business/accept-payments/checkout) · [API de órdenes de PayPal](https://developer.paypal.com/api/orders/v2)
