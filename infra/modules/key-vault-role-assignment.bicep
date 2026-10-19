// Grants one principal "Key Vault Secrets User" on one existing vault, scoped
// to just that vault. Split into its own module so callers needing to grant
// access on a vault in a different resource group than their own deployment
// can do so via `scope: resourceGroup(...)` on the module invocation --
// a resource cannot declare a cross-resource-group scope directly.

@description('Name of the existing Key Vault to grant access on.')
param keyVaultName string

@description('Principal ID (e.g. a managed identity) to grant Key Vault Secrets User.')
param principalId string

resource keyVault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

resource keyVaultSecretsUserRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(keyVault.id, principalId, 'Key Vault Secrets User')
  scope: keyVault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
    principalId: principalId
    principalType: 'ServicePrincipal'
  }
}
