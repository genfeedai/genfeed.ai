# ── Directory ownership proof ─────────────────────────────────────────
# Glama checks this TXT record before it lists the connector as ours. It was
# first added by hand in Route53; allow_overwrite lets this resource adopt that
# record on the next release instead of failing with "record already exists".
# Both tokens are public DNS values. Keep every token that is live, or the apply
# removes the other one.
resource "aws_route53_record" "glama_claim" {
  allow_overwrite = true
  zone_id         = local.zone_id
  name            = "_glama-claim.${var.domain}"
  type            = "TXT"
  ttl             = 300
  records = [
    "glama_claim_b73hR372opGTa5uYXPW6OnqFcL_a4w1J",
    "glama_claim_ws7GvqshsMBOQu3gEbI5hcP_rbvyx1_k",
  ]
}
