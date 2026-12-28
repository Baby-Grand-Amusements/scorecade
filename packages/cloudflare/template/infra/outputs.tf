# The commands ask for this to reach the database.
output "database_id" {
  value = cloudflare_d1_database.scores.id
}
