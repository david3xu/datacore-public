// Phase 3: Gateway as a real, persistent Container App. Same identity
// pattern as runtime.bicep and the same reasoning -- a pre-created
// user-assigned identity, permissioned before deploy, because a Container
// App pulls its image and resolves secrets immediately at creation with no
// separate "start" step.
//
// Unlike Coordinator, Gateway has no local-process or shared-filesystem
// coupling at all (confirmed by inspection: no readFileSync/writeFileSync/
// spawn in services/gateway/src/ outside policy-path loading, which itself
// supports an inline-JSON alternative). It was never blocked by C1 or C2 and
// needed no design work to host, only the same deploy mechanics as Runtime.
//
// Deploy scope: example-hosted-resources (same as main.bicep).

@description('Azure region. Must match the Container Apps environment.')
param location string

@description('Name of the existing Container Apps environment from main.bicep.')
param containerAppsEnvironmentName string

@description('Name of the existing Container Registry from main.bicep, holding the Gateway image.')
param containerRegistryName string

@description('Resource ID of the pre-created user-assigned identity. Must already have AcrPull on the registry and Key Vault Secrets User on the vault before this deploys.')
param identityResourceId string

@description('Gateway image tag, e.g. exampleacr.azurecr.io/datacore-gateway:v1. Built via `az acr build --platform linux/amd64`.')
param gatewayImage string

@description('Key Vault URI holding the Runtime bearer token and policy JSON below.')
param keyVaultUri string

@description('Name of the DATACORE_RUNTIME_BEARER_TOKEN secret in Key Vault -- the token minted for this Gateway\'s own Runtime agent identity via C3 (POST /api/v1/agents), scopes events:write,forward_identity.')
param runtimeTokenSecretName string = 'DATACORE-GATEWAY-RUNTIME-TOKEN'

@description('Name of the DATACORE_GATEWAY_POLICY_JSON secret in Key Vault.')
param policyJsonSecretName string = 'DATACORE-GATEWAY-POLICY-JSON'

@description('URL of the Runtime this Gateway reports governance and usage events to.')
param runtimeUrl string

@description('This Gateway\'s own Runtime agent id -- must match the identity the runtimeTokenSecretName token was minted for.')
param gatewayAgentId string = 'dcp2-gateway'

@description('Provider adapter. \'mock\' proves the topology without real model cost or Foundry credentials; \'openai-compatible\' calls the real hosted LiteLLM proxy (litellm.bicep), which fronts the actual Foundry account.')
param providerAdapter string = 'mock'

@description('Base URL of the OpenAI-compatible provider (the hosted LiteLLM proxy\'s internal FQDN, e.g. http://dcp2-litellm.internal.<domain>:4000). Required when providerAdapter is openai-compatible.')
param providerBaseUrl string = ''

@description('Name of the provider API key secret in Key Vault -- the LiteLLM proxy master key (DATACORE-LITELLM-MASTER-KEY). Required when providerAdapter is openai-compatible.')
param providerApiKeySecretName string = 'DATACORE-LITELLM-MASTER-KEY'

var hasRealProvider = providerAdapter == 'openai-compatible'

@description('App name.')
param appName string = 'dcp2-gateway'

@description('Container port. Matches Gateway\'s own default (services/gateway/src/config/index.ts httpPort default 4210).')
param containerPort int = 4210

@description('External ingress. Same provisional posture as runtime.bicep -- true until the VPN Gateway exists.')
param externalIngress bool = true

resource containerAppsEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: containerAppsEnvironmentName
}

resource containerRegistry 'Microsoft.ContainerRegistry/registries@2023-11-01-preview' existing = {
  name: containerRegistryName
}

resource gatewayApp 'Microsoft.App/containerApps@2024-03-01' = {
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
          name: 'gateway-policy-json'
          keyVaultUrl: '${keyVaultUri}secrets/${policyJsonSecretName}'
          identity: identityResourceId
        }
        ...(hasRealProvider ? [
          {
            name: 'provider-api-key'
            keyVaultUrl: '${keyVaultUri}secrets/${providerApiKeySecretName}'
            identity: identityResourceId
          }
        ] : [])
      ]
    }
    template: {
      containers: [
        {
          name: 'datacore-gateway'
          image: gatewayImage
          env: concat(
            [
              {
                name: 'DATACORE_RUNTIME_URL'
                value: runtimeUrl
              }
              {
                name: 'DATACORE_RUNTIME_BEARER_TOKEN'
                secretRef: 'runtime-bearer-token'
              }
              {
                name: 'DATACORE_GATEWAY_AGENT_ID'
                value: gatewayAgentId
              }
              {
                name: 'DATACORE_GATEWAY_POLICY_JSON'
                secretRef: 'gateway-policy-json'
              }
              {
                name: 'DATACORE_GATEWAY_PROVIDER_ADAPTER'
                value: providerAdapter
              }
              {
                name: 'DATACORE_HTTP_PORT'
                value: string(containerPort)
              }
            ],
            hasRealProvider ? [
              {
                name: 'DATACORE_GATEWAY_PROVIDER_BASE_URL'
                value: providerBaseUrl
              }
              {
                name: 'DATACORE_GATEWAY_PROVIDER_API_KEY'
                secretRef: 'provider-api-key'
              }
              {
                name: 'DATACORE_GATEWAY_PROVIDER_REQUEST_PATH'
                value: '/v1/chat/completions'
              }
            ] : []
          )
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

output gatewayAppFqdn string = gatewayApp.properties.configuration.ingress.fqdn
output gatewayAppId string = gatewayApp.id
