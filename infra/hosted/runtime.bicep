// Phase 2: Runtime as a real, persistent Container App -- not a throwaway
// job. Distinct from latency-probe.bicep in one structural way that matters:
// Container Apps Jobs with a managed identity fail to schedule in a
// VNet-integrated environment (Microsoft.App control-plane bug, confirmed
// against microsoft/azure-container-apps#1804, filed independently by
// another user the same week this was found here); regular Container Apps
// with the identical identity work correctly. Runtime is a
// Microsoft.App/containerApps resource for exactly that reason, not only
// because it needs to be always-on.
//
// Uses a pre-created user-assigned identity (identityResourceId, identityId)
// rather than SystemAssigned. A SystemAssigned identity does not exist until
// the resource itself is created, and a Container App pulls its image and
// resolves its secrets immediately at creation -- there is no separate
// "start" step the way a Job has. Granting RBAC to an identity that does not
// exist yet cannot happen, so the first revision would race the identity's
// own RBAC propagation. A pre-created identity, permissioned before this
// template runs, has no such race.
//
// Deploy scope: example-hosted-resources (same as main.bicep).

@description('Azure region. Must match the Container Apps environment.')
param location string

@description('Name of the existing Container Apps environment from main.bicep. Must be VNet-integrated (see network.bicep) for Runtime to reach the private Postgres server from postgres.bicep.')
param containerAppsEnvironmentName string

@description('Name of the existing Container Registry from main.bicep, holding the Runtime image.')
param containerRegistryName string

@description('Resource ID of the pre-created user-assigned identity. Must already have AcrPull on the registry and Key Vault Secrets User on the vault before this deploys -- see infra/README.md deploy order.')
param identityResourceId string

@description('Runtime image tag, e.g. exampleacr.azurecr.io/datacore-runtime:v1. Built via `az acr build --platform linux/amd64` (build for the wrong architecture and the container fails to start with no useful log output, indistinguishable from a hang -- see the G7 probe history in the deployment plan).')
param runtimeImage string

@description('Key Vault URI (e.g. https://example-vault.vault.azure.net/) holding the connection string and secrets below.')
param keyVaultUri string

@description('Name of the DATACORE_DATABASE_URL secret in Key Vault. Point this at the private-access server (postgres.bicep), not the public one, once the private one holds current data.')
param databaseUrlSecretName string = 'DATACORE-DATABASE-URL-PRIVATE'

@description('Name of the DATACORE_ENCRYPTION_KEY secret in Key Vault.')
param encryptionKeySecretName string = 'DATACORE-RUNTIME-ENCRYPTION-KEY'

@description('Name of the DATACORE_HTTP_API_KEY secret in Key Vault.')
param httpApiKeySecretName string = 'DATACORE-RUNTIME-HTTP-API-KEY'

@description('Name of the worker-registry JSON secret in Key Vault, mounted as a file at DATACORE_WORKER_REGISTRY_PATH. Dispatch preflight (services/runtime/src/features/tasks/team-state-readiness.ts) checks the assigned worker against this registry before Coordinator\'s dispatchMode branch is ever reached -- a task assigned to an unregistered worker is blocked as "not registered in Datacore" regardless of executor config. Hosted registry content is generated from infra/hosted/dcp2-worker-fleet.json; Local Edition continues to create its own install-specific registry. Empty string omits the registry from the mounted volume, matching the file\'s own "missing" status (a real, valid Runtime state, not an error) rather than always mounting one.')
param workerRegistrySecretName string = ''

@description('Name of the worker-presence JSON secret in Key Vault, mounted as a file at DATACORE_WORKER_PRESENCE_PATH. A second, independent gate from the registry above: Coordinator\'s launcherPresenceFailure check (services/coordinator/src/features/dispatch/service.ts) blocks any host-worker-bridge-targeting profile as worker_launcher_not_live unless the assigned worker also has current presence -- checked regardless of push/pull dispatch mode, since recording a pull intent nobody will claim is not useful either. Empty string omits presence from the mounted volume.')
param workerPresenceSecretName string = ''

@description('App name. Kept a parameter so a blue/green or version-suffixed redeploy does not collide with the running instance.')
param appName string = 'dcp2-runtime'

@description('Container port. Locked at 43123 per docs/architecture/DIRECTORY.md; parameterized only so this template does not hide the source of truth.')
param containerPort int = 43123

@description('External ingress. True is the current, provisional state -- Phase 2\'s actual target is Runtime reachable only over the (not yet built) VPN Gateway, behind a private endpoint. External stays true until that exists; the real security boundary today is the bearer token, the same trust model already accepted for local installs.')
param externalIngress bool = true

@description('Projects the task completion-evidence gate applies to (DATACORE_TASK_EVIDENCE_GATE_PROJECTS). \'*\' is every project, which is what dcp2 runs; before this parameter existed the value was set only on the deployment, so a redeploy from this template silently turned the gate off (codebase inventory 0b.4). The code default is empty; compose and Local Edition opt in when their stand-in workers can send completion evidence.')
param taskEvidenceGateProjects string = '*'

@description('Projects the MCP schema-audit gate applies to (DATACORE_MCP_SCHEMA_AUDIT_GATE_PROJECTS). \'*\' matches dcp2; the code default is empty.')
param mcpSchemaAuditGateProjects string = '*'

@description('Projects the Runtime current-source gate applies to (DATACORE_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS): a completion there is refused unless the Runtime reports it is running current source, which it derives from DATACORE_RUNTIME_IMAGE (set below from runtimeImage). \'azure-smoke\' matches dcp2, where it has been on since 2026-09-25 and was proven on a real completion; the code default is empty.')
param runtimeCurrentSourceGateProjects string = 'azure-smoke'

var hasWorkerRegistry = !empty(workerRegistrySecretName)
var hasWorkerPresence = !empty(workerPresenceSecretName)
var hasWorkerState = hasWorkerRegistry || hasWorkerPresence

resource containerAppsEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: containerAppsEnvironmentName
}

resource containerRegistry 'Microsoft.ContainerRegistry/registries@2023-11-01-preview' existing = {
  name: containerRegistryName
}

resource runtimeApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityResourceId}': {}
    }
  }
  properties: {
    environmentId: containerAppsEnvironment.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: externalIngress
        targetPort: containerPort
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: containerRegistry.properties.loginServer
          identity: identityResourceId
        }
      ]
      secrets: [
        {
          name: 'datacore-database-url'
          keyVaultUrl: '${keyVaultUri}secrets/${databaseUrlSecretName}'
          identity: identityResourceId
        }
        {
          name: 'datacore-encryption-key'
          keyVaultUrl: '${keyVaultUri}secrets/${encryptionKeySecretName}'
          identity: identityResourceId
        }
        {
          name: 'datacore-http-api-key'
          keyVaultUrl: '${keyVaultUri}secrets/${httpApiKeySecretName}'
          identity: identityResourceId
        }
        ...(hasWorkerRegistry ? [
          {
            name: 'datacore-worker-registry'
            keyVaultUrl: '${keyVaultUri}secrets/${workerRegistrySecretName}'
            identity: identityResourceId
          }
        ] : [])
        ...(hasWorkerPresence ? [
          {
            name: 'datacore-worker-presence'
            keyVaultUrl: '${keyVaultUri}secrets/${workerPresenceSecretName}'
            identity: identityResourceId
          }
        ] : [])
      ]
    }
    template: {
      // Both worker-state files share one volume and one mount path -- two
      // Secret-type volumes cannot mount at the same path, and both files
      // are consumed together by the same dispatch preflight sequence.
      volumes: hasWorkerState ? [
        {
          name: 'worker-state-volume'
          storageType: 'Secret'
          secrets: concat(
            hasWorkerRegistry ? [
              {
                secretRef: 'datacore-worker-registry'
                path: 'worker-registry.json'
              }
            ] : [],
            hasWorkerPresence ? [
              {
                secretRef: 'datacore-worker-presence'
                path: 'worker-presence.json'
              }
            ] : []
          )
        }
      ] : []
      containers: [
        {
          name: 'datacore-runtime'
          image: runtimeImage
          env: concat(
            [
              {
                name: 'DATACORE_DATABASE_URL'
                secretRef: 'datacore-database-url'
              }
              {
                name: 'DATACORE_ENCRYPTION_KEY'
                secretRef: 'datacore-encryption-key'
              }
              {
                name: 'DATACORE_HTTP_API_KEY'
                secretRef: 'datacore-http-api-key'
              }
              {
                name: 'DATACORE_TASK_EVIDENCE_GATE_PROJECTS'
                value: taskEvidenceGateProjects
              }
              {
                name: 'DATACORE_MCP_SCHEMA_AUDIT_GATE_PROJECTS'
                value: mcpSchemaAuditGateProjects
              }
              {
                // Derived from the image itself so the two cannot drift. The
                // Runtime reports current-source only when this names
                // :<package version>-<commit>; left unset, a redeploy would
                // report unknown and the current-source gate would refuse every
                // completion in its projects.
                name: 'DATACORE_RUNTIME_IMAGE'
                value: runtimeImage
              }
              {
                name: 'DATACORE_RUNTIME_CURRENT_SOURCE_GATE_PROJECTS'
                value: runtimeCurrentSourceGateProjects
              }
            ],
            hasWorkerRegistry ? [
              {
                name: 'DATACORE_WORKER_REGISTRY_PATH'
                value: '/mnt/secrets/worker-registry.json'
              }
            ] : [],
            hasWorkerPresence ? [
              {
                name: 'DATACORE_WORKER_PRESENCE_PATH'
                value: '/mnt/secrets/worker-presence.json'
              }
            ] : []
          )
          volumeMounts: hasWorkerState ? [
            {
              volumeName: 'worker-state-volume'
              mountPath: '/mnt/secrets'
            }
          ] : []
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 1
      }
    }
  }
}

output runtimeAppFqdn string = runtimeApp.properties.configuration.ingress.fqdn
output runtimeAppId string = runtimeApp.id
