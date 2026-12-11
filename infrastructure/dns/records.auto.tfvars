# The ad-hoc DNS records managed by this stack. Terraform reads this file automatically.
# Empty on purpose: add an entry below, run `terraform plan`, read it, then apply. Removing an entry deletes that record.
# See records.auto.tfvars.example for every record type.
records = [
  # CNAME
  { zone = "rootslocker.com", name = "agcx22ows5zne3m7a47ks3r5skj6p4g2._domainkey", type = "CNAME", ttl = 600, values = ["agcx22ows5zne3m7a47ks3r5skj6p4g2.dkim.amazonses.com"] },
  { zone = "rootslocker.com", name = "xqcguwwkgvpfb5ggduzsftpvhaksn752._domainkey", type = "CNAME", ttl = 600, values = ["xqcguwwkgvpfb5ggduzsftpvhaksn752.dkim.amazonses.com"] },
  { zone = "rootslocker.com", name = "sbqjmscd5zekaij2a4zyen3s5imtbk6s._domainkey", type = "CNAME", ttl = 600, values = ["sbqjmscd5zekaij2a4zyen3s5imtbk6s.dkim.amazonses.com"] },

  # MX (priority and host); several values in one entry
  { zone = "rootslocker.com", name = "@", type = "MX", ttl = 3600, values = ["1 SMTP.GOOGLE.COM"] },

  # TXT: verification tokens, SPF, DKIM, DMARC (plain text; split text over 255 characters into several quoted strings)
  { zone = "rootslocker.com", name = "@", type = "TXT", values = ["google-site-verification=aPP3eA0uDUNTlFaE-MCKiQ3aZA_VWE6t1fZ-m4YqwXI", "v=spf1 include:_spf.google.com ~all"] },
  { zone = "rootslocker.com", name = "google._domainkey", type = "TXT", values = ["v=DKIM1;k=rsa;p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCT0QPneT64drQ9z5cm68E3xbfjSjW6bYm3HROLfB3gRDF3M4GWb12PFj9YG4zDNIGMm2gDo+s7qgIkjcsXm//2qjT/7Yyzz+PhaSZQAuYY/BH33U68lAE4m5sU24Hj+rFh7N12kQa+cq+Ron6W/AWbj7Php+DSm/7PFVdP6mDvDQIDAQAB"] },
  # DMARC step 1 of 3 (security audit 2026-12-01, F5): still p=none, so delivery does not change; the daily aggregate
  # reports show every service sending as @rootslocker.com. After 2-4 weeks of clean reports: p=quarantine, then p=reject.
  { zone = "rootslocker.com", name = "_dmarc", type = "TXT", values = ["v=DMARC1; p=none; rua=mailto:dmarc-reports@rootslocker.com"] },
  { zone = "rootslocker.com", name = "openai-business-profile.beta", type = "TXT", values = ["openai-business-profile=ZemB8iH87-KwUzTlBNEbF_vP3s6IDOqEQ9pc230OAHs"] },
  { zone = "rootslocker.com", name = "openai-business-profile", type = "TXT", values = ["openai-business-profile=oyIWm7x0iF_dh8Q173f06gbpFbBcVGzA-D1XA_fockY"] },

  # NS: delegate a subdomain to another account's zone (never the apex)
  { zone = "rootslocker.com", name = "stg", type = "NS", ttl = 172800, values = ["ns-365.awsdns-45.com", "ns-1785.awsdns-31.co.uk", "ns-764.awsdns-31.net", "ns-1211.awsdns-23.org"] },
]
