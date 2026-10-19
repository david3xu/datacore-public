// Phase 3: Coordinator as a real, persistent Container App. Same identity
// pattern as runtime.bicep and gateway.bicep.
//
// Unlike Gateway, Coordinator did carry two real local couplings before it
// could be hosted -- both resolved in product code, not by this template:
//   - C2 (ADR 0026): the executor-capability projection is Runtime table
//     state, published over HTTP, not a shared-mount file.
//   - C1 (ADR 0027): executor profiles opt into dispatchMode "pull" to
//     record a coordination_dispatch_requested event instead of spawning a
//     local process. Selection is per profile, not global -- direct-spawn
//     profiles that never involved the host-worker-bridge are unaffected.
//
// The executor config JSON has no first-class Container Apps env-var
// input (Coordinator only reads it from a file path), so it is delivered
// as a Key Vault secret mounted as a file via a Secret-type volume, the
// same identity-authenticated path every other secret here uses -- no new
// trust mechanism, just a different consumption shape.
//
// Deploy scope: example-hosted-resources (same as main.bicep).

@description('Azure region. Must match the Container Apps environment.')
param location string

@description('Name of the existing Container Apps environment from main.bicep.')
param containerAppsEnvironmentName string

@description('Name of the existing Container Registry from main.bicep, holding the Coordinator image.')
param containerRegistryName string

@description('Resource ID of the pre-created user-assigned identity. Must already have AcrPull on the registry and Key Vault Secrets User on the vault before this deploys.')
param identityResourceId string

@description('Coordinator image tag, e.g. exampleacr.azurecr.io/datacore-coordinator:v1. Built via `az acr build --platform linux/amd64`.')
param coordinatorImage string

@description('Key Vault URI holding the Runtime bearer token and executor config below.')
param keyVaultUri string

@description('Name of the DATACORE_RUNTIME_BEARER_TOKEN secret in Key Vault -- the token minted for this Coordinator\'s own Runtime agent identity via C3, scopes events:read,events:write,tasks:read,tasks:write,forward_identity.')
param runtimeTokenSecretName string = 'DATACORE-COORDINATOR-RUNTIME-TOKEN'

@description('Name of the executor config JSON secret in Key Vault, mounted as a file. The dcp2 catalog is generated from infra/hosted/dcp2-worker-fleet.json. At least one profile should carry "dispatch_mode": "pull" for any target that goes through the host-worker-bridge -- direct-spawn profiles do not need it and are unaffected either way.')
param executorConfigSecretName string = 'DATACORE-COORDINATOR-EXECUTOR-CONFIG'

@description('URL of the Runtime this Coordinator polls and dispatches against.')
param runtimeUrl string

@description('This Coordinator\'s own Runtime agent id -- must match the identity the runtimeTokenSecretName token was minted for.')
param coordinatorAgentId string = 'dcp2-coordinator'

@description('Project scope this Coordinator instance is restricted to.')
param projectScope string

@description('App name.')
param appName string = 'dcp2-coordinator'

@description('Container port. Matches services/coordinator/Dockerfile EXPOSE.')
param containerPort int = 44110

@description('External ingress. Same provisional posture as runtime.bicep and gateway.bicep -- true until the VPN Gateway exists. Coordinator\'s /health and /ready are the only things this exposes; dispatch itself is outbound-only (Coordinator polls Runtime, never receives pushed calls, per ADR 0025 item C1).')
param externalIngress bool = true

@description('Review auto-dispatch (DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED): create a review for each completed implementation and settle its verdict into a close or rework task. True matches dcp2; before this parameter existed the value was set only on the deployment, so a redeploy from this template silently turned review auto-dispatch off (codebase inventory 0b.4). The Coordinator code default stays off.')
param reviewAutoDispatcherEnabled bool = true

resource containerAppsEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: containerAppsEnvironmentName
}

resource containerRegistry 'Microsoft.ContainerRegistry/registries@2023-11-01-preview' existing = {
  name: containerRegistryName
}

resource coordinatorApp 'Microsoft.App/containerApps@2024-03-01' = {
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
          name: 'runtime-bearer-token'
          keyVaultUrl: '${keyVaultUri}secrets/${runtimeTokenSecretName}'
          identity: identityResourceId
        }
        {
          name: 'executor-config'
          keyVaultUrl: '${keyVaultUri}secrets/${executorConfigSecretName}'
          identity: identityResourceId
        }
      ]
    }
    template: {
      volumes: [
        {
          name: 'executor-config-volume'
          storageType: 'Secret'
          secrets: [
            {
              secretRef: 'executor-config'
              path: 'executors.json'
            }
          ]
        }
      ]
      containers: [
        {
          name: 'datacore-coordinator'
          image: coordinatorImage
          env: [
            {
              name: 'DATACORE_RUNTIME_URL'
              value: runtimeUrl
            }
            {
              name: 'DATACORE_RUNTIME_BEARER_TOKEN'
              secretRef: 'runtime-bearer-token'
            }
            {
              name: 'DATACORE_HTTP_PORT'
              value: string(containerPort)
            }
            {
              name: 'DATACORE_COORDINATOR_AGENT_ID'
              value: coordinatorAgentId
            }
            {
              name: 'DATACORE_COORDINATOR_PROJECT_SCOPE'
              value: projectScope
            }
            {
              name: 'DATACORE_EXECUTOR_CONFIG_PATH'
              value: '/mnt/secrets/executors.json'
            }
            {
              name: 'DATACORE_REVIEW_AUTO_DISPATCHER_ENABLED'
              value: reviewAutoDispatcherEnabled ? 'true' : 'false'
            }
          ]
          volumeMounts: [
            {
              volumeName: 'executor-config-volume'
              mountPath: '/mnt/secrets'
            }
          ]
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

output coordinatorAppFqdn string = coordinatorApp.properties.configuration.ingress.fqdn
output coordinatorAppId string = coordinatorApp.id
