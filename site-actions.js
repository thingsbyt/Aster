const { findMatchingSitePolicy, modeAllowsAction } = require('./site-permissions');

function autoApproveSiteAction(pageUrl, allowedDomainsOrPolicy, formTarget = null, actionKind = 'any') {
  let page; try { page = new URL(pageUrl); } catch { return false; }
  if (page.protocol !== 'https:' || page.port || page.username || page.password) return false;
  const domain = page.hostname.toLowerCase().startsWith('www.') ? page.hostname.toLowerCase().slice(4) : page.hostname.toLowerCase();
  if (Array.isArray(allowedDomainsOrPolicy)) {
    if (!allowedDomainsOrPolicy.includes(domain)) return false;
  } else if (allowedDomainsOrPolicy && typeof allowedDomainsOrPolicy === 'object') {
    const domains = Array.isArray(allowedDomainsOrPolicy.domains) ? allowedDomainsOrPolicy.domains : [];
    const autoDomains = Array.isArray(allowedDomainsOrPolicy.autoActionDomains) ? allowedDomainsOrPolicy.autoActionDomains : [];
    const perms = allowedDomainsOrPolicy.sitePermissions && typeof allowedDomainsOrPolicy.sitePermissions === 'object' ? allowedDomainsOrPolicy.sitePermissions : {};
    const matched = findMatchingSitePolicy(domain, domains, perms, autoDomains);
    if (!matched || !modeAllowsAction(matched.mode, actionKind)) return false;
  } else {
    return false;
  }
  if (formTarget) {
    let target; try { target = new URL(formTarget, page); } catch { return false; }
    if (target.origin !== page.origin) return false;
  }
  return true;
}
module.exports = { autoApproveSiteAction };
