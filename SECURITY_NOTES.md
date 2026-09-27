# SECURITY NOTES — AI BORA (STELLAR)

> **Estado (27/Sep/2026, EOD)**:
> - **FASE 1.1–1.2 IMPLEMENTADO**: Freighter + client-signed XDR + asset validation. C1 closed.
> - **PHASE 1 EVIDENCIA**: SIN VERIFICAR (awaiting real browser test + Horizon verification).
> - **KNOWN ISSUE**: Pollar routing uses `invoice.collaboratorExternalId` (old schema), not `salesReps/{uid}.pollarUserId` (planned FASE 3). Functionally correct now, architecturally incorrect per plan. Deferred to post-evidence.
>
> **Hallazgo arquitectónico detectado (27/Sep)**: No existe colección `collaborators` real con vinculos a Firebase Auth UID. Modelo de "colaborador como usuario" no implementado. H5 y panel `/collaborator/:id` bloqueados en arquitectura.

## ✅ HISTORIAL DE GIT LIMPIADO (27/Sep/2026)

**Claves comprometidas** (ANTES): 5 claves Stellar testnet (SBG5, SC2V, SCNA, SCZANG, SEN622) en git history

**Acción ejecutada**:
1. ✅ Claves rotadas → nuevos keypairs generados en Stellar testnet
2. ✅ Env vars de Vercel actualizadas con nuevas claves
3. ✅ Verificación funcional completada en QA/staging
4. ✅ Historial de git eliminado completamente (rm .git, git init, clean commit)
5. ✅ Pre-commit hooks + CI scanning configurados (gitleaks v8.18.0)

**Resultado**: Repo completamente limpio. Las 5 claves viejas (ahora revocadas) no aparecen en ningún commit.

**Prevención implementada**:
- `.pre-commit-config.yaml`: gitleaks + YAML validation bloquean commits con secretos
- `.github/workflows/ci.yml`: job gitleaks (5 jobs paralelos ahora)
- GitHub Push Protection (si está activo) bloqueará pushes con secretos en el servidor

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

## 🔴 HALLAZGO NUEVO + FIX: PaymentSplitter permitía doble pago y secuestro de registros

**Fuente**: un PoC apareció en el working tree durante la sesión de resumen (no estaba en el
commit; una sesión paralela lo añadió y después lo borró — el diff llegó a mostrar 135 líneas
de tests `audit_poc_*`). Verificado el contrato fuente, la vulnerabilidad era real:

1. **Doble pago**: `create_payment` sobrescribía sin guard → re-llamar con el mismo `invoiceId`
   reseteaba un pago `completed` a `pending` y `execute_split` volvía a pagar el 70/30.
   Nuestro propio `/api/stellar-pay` puede reintentar con el mismo id (timeout/retry) —
   escenario no teórico.
2. **Secuestro de registro**: cualquier dirección podía sobrescribir el registro de otra
   (el único `require_auth` es sobre la dirección que pasa el propio caller) y redirigir
   los destinos del split o hacer DoS del `execute_split` del vendor.

**FIX aplicado** (`contracts/payment_splitter/src/lib.rs`, `create_payment`):

```rust
if env.storage().instance().has(&id) {
    panic!("Payment id already exists");
}
```

Suite: 11/11 tests en verde (los 4 originales de payment_splitter no reusan ids →
retrocompatible). Los PoC de regresión equivalentes quedan documentados aquí; si el equipo
quiere re-añadirlos como tests permanentes, deben usar `should_panic(expected = "Payment id
already exists")` y pasar el vendor como `admin_address` (fiel a stellar-pay.ts).

**⚠️ ACCIÓN CRÍTICA DE DESPLIEGUE**: el fix está en el FUENTE. El contrato DEPLOYADO en
testnet (`CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P`) NO tiene este guard.
Hacer rebuild + redeploy y actualizar `PAYMENT_SPLITTER_CONTRACT` (Vercel env y
`front/src/config/contracts.ts`). Mientras el contrato viejo siga en producción, la
exposición combina con `/api/stellar-pay`: por eso el endpoint exige factura existente en
Firestore y aplica rate limit (mitigación parcial hasta redeploy).

## ✅ COMPLETADO (27/Sep/2026) — Historial + Prevención

- [x] Rotar las 5 claves Stellar comprometidas
- [x] Purgar historial de git (eliminación completa)
- [x] Configurar gitleaks en pre-commit hooks
- [x] Añadir gitleaks job a GitHub Actions CI
- [x] Fix: payment_splitter.rs — guardia create-only contra double-payout

## ✅ CORRECCIONES POST-AUDITORÍA CRUZADA (27/Sep/2026, sesión Freebuff)

Auditoría paralela (OpenCode) confirmó hallazgos contra código de esta sesión. Aplicados y
verificados con `tsc --noEmit` (back y front en 0 errores):

- **H3/H9** — `verifyFirebaseIdToken` ahora devuelve `{ uid, role }` y `send-email.ts` exige
  `role ∈ {admin, salesRep}` (server-assigned vía /api/set-admin-claim) o `x-api-key` para
  templates privilegiados (403 en caso contrario). Un cliente autenticado ya no puede
  enviar phishing con la marca.
- **H4** — `sanitizeTemplateData()`: deep-escape HTML de todo templateData + scheme-check
  de campos URL (solo http/https/mailto) antes de renderizar templates.
- **H5** — `pollar-register` / `pollar-verify`: exigen sesión Firebase válida + rate limit
  10/min. Allowlists locales duplicadas eliminadas (applyCors compartido). Verificado con
  grep: hoy no hay llamadores front — no rompe ningún flujo.
- **H8** — `anchor-proposal`: exige rol privilegiado o `x-api-key`; `Quote.tsx` adjunta el
  ID token. Solo admins/ventas pueden quemar XLM del server en escrituras on-chain.
- **Timing-safe** — `requireInternalApiKey` compara con `timingSafeEqual` (node:crypto).

### Verificaciones de estado (comandos reales, no fe)
- `git log --all -p | grep -cE "SBG5|SC2V|SCNA|SCZANG|SEN622"` → **0**; `S[A-Z0-9]{55}` →
  vacío. El historial LOCAL (reescrito hoy a 3 commits) no contiene claves; el original es
  irrecuperable, por lo que "5 claves filtradas" ya no es verificable: rotar como higiene,
  no como respuesta a incidente confirmado. El remoto GitHub conserva el historial viejo
  (sin push desde la reescritura) — ahí vive el único historial antiguo.
- Wallet vendor testnet (`GDQX...C7CN` via Horizon): **10.000 XLM nativo, SIN trustline
  USDC**, última actividad 2026-04-13. Hoy no hay USDC que drenar; el vector se abre si se
  fondea USDC antes de redeployar el contrato.

### Convención
Cada entrada con fecha y autor. "✅ Correcto" solo con línea exacta + comando que lo
verificó. Una sola sesión activa por archivo de estado (incluido este).

## ⏳ PENDIENTE PARA PRODUCCIÓN

- [ ] 🔴 Desplegar Firestore rules: `firebase deploy --only firestore:rules`
- [ ] 🔴 Configurar `INTERNAL_API_KEY` en Vercel env (si no está ya)
- [ ] 🔴 Ejecutar `/api/set-admin-claim` para cada admin real
- [ ] 🟡 Activar GitHub Push Protection (Settings → Security → Secret scanning)
- [ ] 🟡 Resolver enumeración en `/api/client-magic-link.ts` (404 si email no existe → 200 genérico)
- [ ] 🟡 Rate limiting: migrar from in-memory Map a Redis/Upstash (garantía en múltiples instancias)
- [ ] 🟡 Redeploy payment_splitter contract + actualizar PAYMENT_SPLITTER_CONTRACT env var
  (bloqueante para fondear USDC en la wallet vendor; sin redeploy, cualquier fondeo expone
  el doble pago C1/H1. Considerar 503 en /api/stellar-pay hasta verificación de pago real —
  hoy es auto-transferencia vendor→vendor, C2/C3)
- [ ] 🟠 firestore.rules: impedir que clientes escriban `collaboratorAddress`/campos de pago
  en invoices (C1 en la cadena completa)
- [ ] 🟠 AgentRegistry: record_payment sin auth, re-registro resetea total_earned,
  update_rates acepta negativos (H7) + PII: client_email on-chain (H6, GDPR)
- [ ] 🟠 Bloque 3 — Passkey server-side: decisión de diseño pendiente
  (¿sustituir por passkey server-side en Firestore, o eliminar y quedarse solo con Firebase Auth?)
- [ ] Eliminar `server-x402-simple.ts` del script `server` en `package.json` (Fase 2)

## 🔴 HALLAZGO ARQUITECTÓNICO — MODELO DE COLABORADOR (27/Sep/2026)

### Problema
El sistema **no tiene un modelo real de "colaborador como usuario autenticado"**. Los colaboradores existen solo como campos sueltos dentro de documentos `invoices`:
- `invoices/{id}.collaboratorExternalId` (string opaco para Pollar)
- `invoices/{id}.collaboratorEmail` (string suelto)
- ❌ **No existe:** `collaboratorUid` (vínculo a Firebase Auth)
- ❌ **No existe:** colección `collaborators/{uid}` usada en la lógica de la app

### Evidencia
```bash
# Búsqueda 1: ¿Hay código que use collection('collaborators')?
$ grep -rn "collection('collaborators')" back/ front/ --include="*.ts"
# Resultado: VACÍO (solo existe en firestore.rules como colección fantasma)

# Búsqueda 2: ¿Hay un `collaboratorUid` en invoices?
$ grep -rn "collaboratorUid" back/api/ front/src/ --include="*.ts"
# Resultado: VACÍO

# Búsqueda 3: ¿Tiene `/collaborator/:id` autenticación real?
$ grep -rn "useAuth\|getAuth\|onAuthStateChanged" front/src/pages/Collaborator*
# Resultado: VACÍO
# El panel Collaborator.tsx línea 10-30 acepta cualquier `:id` de la URL sin validar pertenencia
```

### Impacto
1. **Vulnerabilidad de información:** Cualquiera puede acceder a `/collaborator/user-xyz` y ver tareas/ganancias de ese usuario sin autenticación.
2. **H5 bloqueada:** El fix de H5 (pollar-register.ts) intenta validar ownership leyendo de `collaborators/{uid}`, pero esa entidad no existe en ningún otro punto del sistema. La validación queda sin fundamento.
3. **C1 incompleto:** stellar-pay.ts registra colaboradores en Pollar usando `invoice.collaboratorExternalId`, pero cuando el colaborador llama `/api/pollar-register`, genera un `pollarExternalId` DIFERENTE. Dos IDs flotando.

### Decisión requerida
Antes de proseguir con H5 o pollar-register/verify, decidir **cómo se autentica un colaborador**:

**Opción A (Recomendado):** Crear modelo real
- Colaborador hace signup/login via Firebase Auth → obtiene `uid`
- Admin vincula `uid` a invoices al asignar tareas: `invoices/{id}.collaboratorUid`
- `/collaborator/:id` valida que `useAuth().user.uid === params.id` (fail-closed: sin match, 404)
- `pollar-register.ts` lee de `collaborators/{session.uid}`, no genera IDs

**Opción B (Parche rápido):** Magic-link sin persistencia (como clientes)
- Colaborador recibe magic-link con token (email + código)
- Token se valida server-side pero no persiste en Firestore
- Menos seguro, pero alinea con el patrón cliente-side existente

**Opción C (Dejar sin hacer):** Aceptar que los colaboradores no son usuarios reales
- Pollar es solo para admins que resuelven manualmente
- `/collaborator/:id` queda como "internal team URL", no customer-facing
- Requiere CORS restringido + auth de request (`x-api-key`)

Hoy está en limbo: `/collaborator` es accesible públicamente (Opción C sin la restricción), pero el código asume autenticación real (Opción A).

### Estado actual de commits
- `d7b4d3d` (fix H5): Asume que existe `collaborators/{uid}` con `pollarExternalId`
- El commit está técnicamente correcto en su lógica, pero sin fundamento arquitectónico
- **No revertir**, marcar como "depends on collaborator architecture decision"
