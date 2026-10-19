// The first thing meant to run in Phase 2, before Runtime, Coordinator, or
// Gateway are built and deployed here: a single throwaway Container Apps Job
// answering the one open question that matters -- co-located append latency
// -- for a few dollars, without standing up the full topology.
//
// What it proves and what it does not: this measures Runtime-to-Postgres
// latency when both are in the same region, the thing Phase 1's WAN number
// could not measure (see docs/archive/architecture/azure-hybrid-deployment-plan.md,
// Phase 1's round-trip amplification finding). It does not stand up a real,
// permanent Runtime service -- that is later work with real ingress, real
// identity distribution, and a real database, not a throwaway job against a
// scratch database.
//
// Requires infra/hosted/main.bicep's Container Apps environment to already
// exist. Does not require infra/modules/existing-resources.bicep to have run
// first -- this template resolves the Key Vault directly, cross-resource-group,
// via an explicit scope rather than a passed-in output, so it can be deployed
// standalone.
//
// Deploy scope: example-hosted-resources (same as main.bicep).

@description('Azure region. Must match the Container Apps environment.')
param location string

@description('Name of the existing Container Apps environment from main.bicep.')
param containerAppsEnvironmentName string

@description('Resource group holding the Postgres server and Key Vault (example-existing-resources as of 2026-08-10). Not assumed equal to the resource group this deployment targets.')
param sharedResourceGroupName string

@description('Name of the existing Key Vault holding DATACORE-DATABASE-URL.')
param keyVaultName string

@description('Container image for the probe. Must contain bun, the services/runtime source or build, and proofs/append-latency. Not published by this template -- build and push it to the Phase 2 ACR (main.bicep outputs containerRegistryLoginServer) first. See the README for what its entrypoint must do: create a throwaway scratch database on the shared server, generate throwaway Runtime bootstrap secrets, mint a throwaway agent token, start Runtime, run prove-append-latency.sh, print the result, then drop the scratch database.')
param probeImage string

@description('Name of the existing Container Registry from main.bicep, holding probeImage. Admin credentials are disabled on that registry, so pulling requires granting AcrPull to the job managed identity, done below.')
param containerRegistryName string

@description('Job name. Kept a parameter, not baked, since more than one probe run (e.g. before/after a config change) should not collide.')
param jobName string = 'g7-colocated-probe'

resource containerAppsEnvironment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: containerAppsEnvironmentName
}

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
  scope: resourceGroup(sharedResourceGroupName)
}

resource containerRegistry 'Microsoft.ContainerRegistry/registries@2023-11-01-preview' existing = {
  name: containerRegistryName
}

resource probeJob 'Microsoft.App/jobs@2024-03-01' = {
  name: jobName
  location: location
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    environmentId: containerAppsEnvironment.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 300
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: containerRegistry.properties.loginServer
          identity: 'system'
        }
      ]
      secrets: [
        {
          name: 'datacore-database-url'
          keyVaultUrl: '${keyVault.properties.vaultUri}secrets/DATACORE-DATABASE-URL'
          identity: 'system'
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'g7-probe'
          image: probeImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'DATACORE_DATABASE_URL'
              secretRef: 'datacore-database-url'
            }
          ]
        }
      ]
    }
  }
}

// The job's managed identity needs "Key Vault Secrets User" on the shared
// vault to resolve the secretRef above, scoped to just that vault, not the
// whole shared resource group -- the same least-privilege shape used when
// this vault's RBAC was first set up by hand. A resource cannot declare a
// scope in a different resource group than the file it's deployed in, so
// this is a nested module deployed with an explicit cross-group scope,
// rather than a resource declared inline here.
module keyVaultAccess '../modules/key-vault-role-assignment.bicep' = {
  name: '${jobName}-kv-access'
  scope: resourceGroup(sharedResourceGroupName)
  params: {
    keyVaultName: keyVaultName
    principalId: probeJob.identity.principalId
  }
}

// AcrPull, scoped to just this registry, for the registries.identity:
// system reference above. Same resource group as this deployment, so a
// direct resource assignment rather than a cross-group module.
resource acrPullRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(containerRegistry.id, probeJob.id, 'AcrPull')
  scope: containerRegistry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
    principalId: probeJob.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

output jobId string = probeJob.id
output jobName string = probeJob.name
