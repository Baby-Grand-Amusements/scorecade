# These come from .env, passed on by the commands in package.json.

variable "account_id" {
  type = string
}

variable "name" {
  description = "What the Worker and its database are called in your account."
  type        = string
}

variable "domain" {
  description = "Your own address for the service, such as scores.example.com. Without one it is on workers.dev."
  type        = string
  default     = null
}

variable "zone_id" {
  description = "The zone that the domain is in."
  type        = string
  default     = null
}
