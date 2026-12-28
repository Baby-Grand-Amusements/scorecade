# Your scoring service on Cloudflare. "npm run plan" shows what would change, and "npm run deploy" changes it.
# The file is yours to edit. The commands look for these resources by name, so keep the names.

terraform {
  required_version = ">= 1.8, < 2.0"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.0"
    }
  }
}

# All scores and players. OpenTofu refuses any change that would delete it.
resource "cloudflare_d1_database" "scores" {
  account_id       = var.account_id
  name             = var.name
  read_replication = { mode = "disabled" }
  lifecycle { prevent_destroy = true }
}

# Proves that runs were started by this service. It is kept in the state file, so never share that.
resource "random_password" "signing" {
  length  = 64
  special = false
  lifecycle { prevent_destroy = true }
}

resource "cloudflare_workers_script" "scores" {
  account_id         = var.account_id
  script_name        = var.name
  main_module        = "worker.js"
  content_file       = "${path.module}/../dist/worker.js"
  content_sha256     = filesha256("${path.module}/../dist/worker.js")
  compatibility_date = "2026-12-01"

  # Cloudflare's request logs would hold your players' network addresses.
  observability = { enabled = false }

  bindings = [
    {
      name = "DB"
      type = "d1"
      id   = cloudflare_d1_database.scores.id
    },
    {
      name = "SIGNING_SECRET"
      type = "secret_text"
      text = random_password.signing.result
    },
    # Requests a minute, counted at each Cloudflare location: writes by one player, writes from one
    # connection (network, browser and system), everything from one network, and new runs from one
    # network. A whole school can share a network, so the last two are loose.
    {
      name         = "PLAYER_LIMIT"
      type         = "ratelimit"
      namespace_id = "1001"
      simple       = { limit = 12, period = 60 }
    },
    {
      name         = "CONN_LIMIT"
      type         = "ratelimit"
      namespace_id = "1002"
      simple       = { limit = 120, period = 60 }
    },
    {
      name         = "NET_LIMIT"
      type         = "ratelimit"
      namespace_id = "1003"
      simple       = { limit = 300, period = 60 }
    },
    {
      name         = "RUN_LIMIT"
      type         = "ratelimit"
      namespace_id = "1004"
      simple       = { limit = 600, period = 60 }
    },
  ]
}

# Cloudflare's free address, only while there is no domain of your own.
resource "cloudflare_workers_script_subdomain" "scores" {
  account_id       = var.account_id
  script_name      = cloudflare_workers_script.scores.script_name
  enabled          = var.domain == null
  previews_enabled = false
}

resource "cloudflare_workers_custom_domain" "scores" {
  count = var.domain == null ? 0 : 1

  account_id = var.account_id
  zone_id    = var.zone_id
  hostname   = var.domain
  service    = cloudflare_workers_script.scores.script_name
}

# The daily cleanup of what is no longer needed, at 04:17 UTC.
resource "cloudflare_workers_cron_trigger" "scores" {
  account_id  = var.account_id
  script_name = cloudflare_workers_script.scores.script_name
  schedules   = [{ cron = "17 4 * * *" }]
}
