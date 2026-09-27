# SECURITY NOTES — AI BORA (STELLAR)

> Estado: generado en la Fase 1 de la auditoría (ver Diaagg). Acción requerida del equipo antes de cualquier despliegue.

## 🔴 CLÁVES PRIVADAS FILTRADAS EN GIT (rotar YA)

Las siguientes claves secretas de Stellar aparecen en el historial de Git del repositorio
(`git log --all -p`). Están comprometidas de forma permanente y **deben revocarse/rotarse
inmediatamente**, incluso si ya rotaste algunas:

| Clave (prefijo) | Tipo |
|-----------------|------|
| `SBG5...`  | Stellar secret key (testnet) |
| `SC2V...`  | Stellar secret key (testnet) |
| `SCNA...`  | Stellar secret key (testnet) |
| `SCZANG...`| Stellar secret key (testnet) |
| `SEN622...`| Stellar secret key (testnet) |

### Pasos de rotación (testnet)
1. Genera cuentas nuevas: `stellar keys generate aibora-vendor --fund --network testnet` (Stellar CLI).
2. Mueve cualquier saldo desde las cuentas comprometidas a las nuevas.
3. Actualiza `.env` / secretos de Vercel/Firebase con las nuevas claves.
   NUNCA hagas commit de un `.env`.
4. Elimina del historial los secretos:
   - Uso GitHub DevTools u otra herramienta para purgar el historial,
   - o usa `git filter-repo` localmente y fuerza el push (coordina con el equipo).
5. Añade las claves comprometidas a una lista de bloqueo de rutinas de escaneo
   de secretos (gitleaks / trufflehog CI).

## 🔴 ENDPOINTS QUE YA NO SON SEGUROS / REEMPLAZADOS
- `api/sign-and-submit.ts` — ya no firma XDR arbitrario (solo construye `store_proposal`
  con parámetros validados), exige `x-api-key` (`INTERNAL_API_KEY`) y CORS restringido.
- Firma de transacciones con `VITE_*SECRET` desde el navegador — eliminada.

## 🔴 CAMBIOS REALIZADOS (Fase 1)
- `api/sign-and-submit.ts`: eliminada la firma ciega de XDR, se exige `INTERNAL_API_KEY`,
  CORS restringido.
- `src/pages/Pagamento.tsx` y `src/pages/PaymentFlow.tsx`: eliminado el uso de
  `import.meta.env.VENDOR_SECRET` en el cliente; el split on-chain queda para ejecución server-side.
- `src/services/stellar.ts` y `src/services/soroban.ts`: eliminados los fallbacks a
  `VITE_STELLAR_ADMIN_SECRET` / `VITE_VENDOR_SECRET`.
- `src/pages/StellarPay.tsx`: el secreto de la billetera ya NO se persiste en `localStorage`
  (solo en memoria durante la sesión).
- `firestore.rules`: cubiertas todas las colecciones utilizadas por la app (default deny).

## ✅ BLOQUE 1 APLICADO (sesión de auditoría)

- **`/api/stellar-pay.ts`**: eliminada la confianza en `amountEur`/`collaboratorAddress` del body.
  El monto se deriva server-side de `invoices/{invoiceId}.totalAmount` y el destino del split
  de `invoices/{invoiceId}.collaboratorAddress`. Si el cliente manda una dirección distinta a la
  almacenada → 403. Si la factura no existe → 404. Rate limit 10/min por IP. CORS allowlist.
  - ⚠️ ACCIÓN REQUERIDA: al crear facturas con colaborador, guardar `collaboratorAddress`
    (y opcionalmente `collaboratorExternalId`/`collaboratorEmail`) en el documento de `invoices`
    para que el split on-chain llegue al colaborador y no a la company.
- **`/api/send-email.ts`**: templates divididos en PUBLICOS (rate limit 30/min por IP) y
  PRIVILEGIADOS (exigen `Authorization: Bearer <firebase-idToken>` o `x-api-key`).
  Nombres de template desconocidos → 400.
- **`front/src/services/emailService.ts`**: adjunta el ID token de Firebase en cada envío
  cuando hay sesión activa (flujos admin). Formularios públicos siguen funcionando sin sesión.
- **`/api/client-magic-link.ts`**: rate limit doble (5/h por IP + 3/h por email) y validación
  de formato de email. Anti-enumeración parcial (el 404 sigue revelando si un email es cliente).
- **`back/api/_lib/security.ts`** (nuevo): middleware compartido — API key interna, CORS
  allowlist, rate limiter en memoria (best-effort en serverless) y verificación de ID token.
- **CI (`.github/workflows/ci.yml`, nuevo)**: lint × 3 paquetes + build front + cargo test en
  cada push a main y PR. NOTA: se pospuso deliberadamente añadir gitleaks/trufflehog al CI
  hasta rotar y purgar las 5 claves históricas — si se activa antes de la purga, cada
  push fallará al escanear el historial.
- **Bloque 4**: borrada la capa PT muerta (14 archivos: 4 páginas, 2 componentes, 8 servicios
  duplicados línea a línea de sus equivalentes EN). `npm run lint` verde en los 3 paquetes.

## ✅ BLOQUE 2 APLICADO (sesión de auditoría)

- **`firestore.rules`**: eliminado el segundo bloque `match /proposals/{id}` que relajaba
  `create` a cualquier usuario autenticado. Solo queda el bloque estricto (amount, email,
  status pendiente). Verificado: 1 bloque de proposals, llaves balanceadas.
- **`back/api/set-admin-claim.ts`** (nuevo): asigna el custom claim `role: 'admin'`.
  Requiere `x-api-key` (INTERNAL_API_KEY), rate limit 5/min. Workflow:
  crear usuario en Firebase Console → llamar una vez por admin (por email o uid) →
  el admin debe re-autenticarse para que el claim llegue al ID token.
  Ver `back/api/set-admin-claim.ts` para el comando curl exacto.
- **A4 corregido de raíz**: `client-login-validate.ts` ya no devuelve `clientId` plano.
  Ahora emite un **custom token** Firebase (uid = `client:<clientId>`, claim
  `role: 'client'`) y `ClientLogin.tsx` hace `signInWithCustomToken` antes de navegar
  al portal. El clientId deja de ser la credencial y las rules aplican de verdad.
  El prefijo `client:` mantiene los uids de clientes disjuntos de los usuarios Auth reales.
- **`useAuth.ts`**: el rol ya NO se infiere client-side (antes: cualquier usuario Auth sin
  doc en salesReps era tratado como admin). Ahora: admins solo si el ID token lleva el
  claim `role: 'admin'` (server-assigned); salesRep si tiene doc; `role: 'client'` o uid
  `client:` → no accede al panel.

### ⚠️ ACCIONES REQUERIDAS tras este bloque
1. Desplegar las rules: `firebase deploy --only firestore:rules`
2. Configurar `INTERNAL_API_KEY` en Vercel si no está ya.
3. Ejecutar `/api/set-admin-claim` para cada admin real y re-autenticar.
4. Verificar en Firebase Console → Authentication que los usuarios con claim admin
   son solo los esperados.

## ✅ BLOQUE 3 APLICADO (sesión de auditoría)

- **`back/api/anchor-proposal.ts`** (nuevo): anclaje real de propuestas. Verifica server-side
  que `pdfHash` coincide con el guardado en Firestore (403 si difiere, 404 si no existe),
  lee `amount` de Firestore (nunca del body) y ejecuta `store_proposal` en ProposalRegistry
  firmando con la clave del servidor. Espera confirmación con tope (~40s).
- **`front/src/pages/Quote.tsx`**: tras `createProposal()` llama a `/api/anchor-proposal` y
  persiste `anchorTxHash`/`anchoredAt` en la propuesta (non-blocking: un fallo de anclaje
  no pierde la propuesta).
- **`back/api/verify-proposal.ts`** (nuevo): verificación pública y real. Busca el hash en
  Firestore, lee el registro on-chain vía `get_proposal` y hace doble verificación
  (plataforma + cadena). Devuelve `verified` / `pending` / `not_found` — sin tx falsas.
- **`front/src/pages/Verify.tsx`**: eliminada la verificación fabricada
  (`demo-tx-...`, aceptar cualquier hex de 64). Ahora consulta `/api/verify-proposal`
  y muestra los tres estados reales.
- **`front/src/pages/AgentDemo.tsx`** (nuevo) + ruta `/agent-x402-demo` en App.tsx:
  los 5 enlaces muertos ya no dan 404. Página honesta (sin datos inventados) que
  explica el flujo de `ai/agent.ts` y cómo ejecutarlo.
- **Passkey server-side**: NO aplicado — decisión pendiente del equipo (ver PENDIENTE).

### ⚠️ NOTA sobre ProposalRegistry on-chain
El contrato almacena propuestas por ID (no hay índice por hash). La verificación pública
es por tanto: hash en Firestore + lectura on-chain de `get_proposal(id)` + comparación.
Si quisieras búsqueda directa por hash on-chain, requeriría un contrato con `Vec<(id,hash)>
o storage persistent por hash (cambio de contrato + redeploy).

## ⏳ PENDIENTE PARA EL EQUIPO
- [ ] 🟡 Passkey server-side: guardar credential ID en Firestore y verificar la assertion
  contra él. Hoy la ceremonia WebAuthn de Register/Admin es 100% local (localStorage).
  Decisión de diseño pendiente: ¿sustituir por passkey server-side, o eliminar la
  ceremonia y quedarse solo con Firebase Auth + claim admin (Bloque 2)?
- [ ] 🔴 ROTAR Y PURGAR LAS 5 CLAVES COMPROMETIDAS (sigue pendiente, es lo más urgente):
- [ ] Configurar `INTERNAL_API_KEY` en producción (Vercel env) o deshabilitar el endpoint.
- [ ] Eliminar `server-x402-simple.ts` del script `server` en `package.json` (Fase 2).
- [ ] Decide modelo de firma real on-chain (server-side o Freighter) para el `PaymentSplitter` (Fase 3).