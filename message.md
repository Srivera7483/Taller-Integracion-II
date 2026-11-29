Para el desarrollo de TAL-178 y TAL-179, tener en consideración que paralelamente se está preparando el despliegue productivo de InfraManager en Kubero (Kubernetes). Por lo tanto, se solicita respetar las siguientes consideraciones:

## TAL-178 — Auditoría de transacciones

Priorizar la infraestructura RabbitMQ existente y su cola auditoria.queue, evitando introducir nuevos servicios o dependencias de infraestructura.

No depender de archivos locales persistentes dentro del contenedor. Kubero utiliza sistemas de archivos de solo lectura por defecto y los contenedores pueden reiniciarse o reemplazarse.

Si se utiliza un buffer en memoria, debe tener un tamaño máximo definido y considerar que los registros podrían perderse tras un reinicio.

Si se utiliza RabbitMQ, definir cómo se conservarán y consultarán los registros de auditoría. La cola por sí sola no constituye una base de datos histórica consultable.

No crear tablas, modificar relaciones ni alterar los esquemas Prisma o el MER definitivo.

No utilizar direcciones localhost, IP fijas ni puertos externos de Docker Compose para comunicarse con otros servicios. Utilizar las variables de entorno existentes.

Evitar operaciones bloqueantes y consumos de memoria ilimitados.

Contemplar desconexiones temporales de RabbitMQ sin provocar la caída del API Gateway.

Emitir los logs operativos mediante la salida estándar (stdout/stderr) para permitir su visualización desde Kubero.

No registrar contraseñas, tokens ni credenciales.

Mantener la compatibilidad con los endpoints y permisos PBAC existentes.

## TAL-179 — Vista de auditoría

Consumir los endpoints exclusivamente mediante el API Gateway y el servicio de API existente del frontend.

No incorporar URLs de servicios ni referencias a localhost directamente en los componentes.

Contemplar estados de carga, errores y servicios temporalmente no disponibles.

Mantener la paginación de los registros para evitar descargas masivas de información.

Mantener la compatibilidad con la compilación productiva de Vite y la configuración PWA existente.

## Consideraciones generales

Si alguna implementación requiere nuevas variables de entorno, dependencias de infraestructura, volúmenes persistentes, cambios en los puertos o modificaciones en los comandos de compilación y arranque, comunicarlo antes de integrar los cambios en dev, para coordinarlo con TAL-213 (Despliegue en Kubero).