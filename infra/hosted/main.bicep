// ADR 0025 Phase 2 foundation: the pieces Container Apps needs before any
// service (Runtime, Coordinator, Gateway) is built and deployed onto it.
// Deliberately does not include Runtime/Coordinator/Gateway container app
// definitions or the VPN Gateway -- those are later work, not this template's
// scope. See latency-probe.bicep for the one thing that IS meant to run here
// before the full topology exists: a single throwaway job answering Phase 2's
// co-located append-latency question.
//
// Deploy scope: example-hosted-resources, dedicated to the hosted profile's
// resources and separate from the group holding Postgres, Key Vault, and
// Foundry (example-existing-resources) -- see docs/archive/architecture/azure-hybrid-deployment-plan.md,
// Phase 2, for when this gets built, and its "local profile" / "hosted profile"
// vocabulary for why this directory is named infra/hosted/ rather than
// infra/phase2/: the profile outlives the phase that introduces it.

@description('Azure region for every resource in this template. No default: must match wherever the existing Postgres server (referenced by latency-probe.bicep) actually lives, and that should be an explicit choice each deploy, not an inherited assumption.')
param location string

@description('Short name used to derive resource names (Log Analytics workspace, Container Apps environment, Container Registry). Container Registry names must be globally unique and alphanumeric-only, so keep this short.')
param namePrefix string

@description('Log Analytics workspace SKU.')
param logAnalyticsSku string = 'PerGB2018'

@description('Container Registry SKU. Basic is unambiguous for this workload (docs/archive/operations/azure-workload-plan.md); Premium geo-replication has no justification for a single-region deployment.')
param acrSku string = 'Basic'

@description('Resource ID of the Container Apps infrastructure subnet from network.bicep. Empty string deploys a public, non-VNet-integrated environment (the shape the G7 probe originally ran against); a real value makes this VNet-integrated, required to reach the private-access Postgres server from postgres.bicep. VNet integration is a create-time-only property on this resource type -- there is no update path from one to the other, which is why this parameter exists rather than a later `az containerapp env update`.')
param infrastructureSubnetId string = ''

var acrName = replace('${namePrefix}acr', '-', '')
var hasVnetIntegration = !empty(infrastructureSubnetId)

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${namePrefix}-logs'
  location: location
  properties: {
    sku: {
      name: logAnalyticsSku
    }
  }
}

resource containerAppsEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${namePrefix}-cae'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
    vnetConfiguration: hasVnetIntegration ? {
      infrastructureSubnetId: infrastructureSubnetId
    } : null
  }
}

resource containerRegistry 'Microsoft.ContainerRegistry/registries@2023-11-01-preview' = {
  name: acrName
  location: location
  sku: {
    name: acrSku
  }
  properties: {
    adminUserEnabled: false
  }
}

output containerAppsEnvironmentId string = containerAppsEnvironment.id
output containerAppsEnvironmentName string = containerAppsEnvironment.name
output containerRegistryLoginServer string = containerRegistry.properties.loginServer
output containerRegistryId string = containerRegistry.id
output logAnalyticsWorkspaceId string = logAnalytics.id
