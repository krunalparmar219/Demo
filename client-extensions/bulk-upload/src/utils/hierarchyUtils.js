import { fetchLiferay } from "../services/apiClient";

export const getERC = (type, id) => `${type}_${id}`;

/**
 * Robust Hierarchical Level Sync
 * 1. Sequential search by name/ID fallback
 * 2. PATCH ERC if found, else POST
 * 3. Chunked parallel for high volume
 */
export const syncHierarchyLevel = async (onStageChange, stageKey, label, items, endpoint, searchKey, batchSize = 10) => {
    onStageChange({ stage: stageKey, message: `Syncing ${items.length} ${label}... ` });
    
    for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        await Promise.all(chunk.map(async (item) => {
            try {
                // Try ERC lookup first
                await fetchLiferay(`${endpoint}by-external-reference-code/${item.externalReferenceCode}`);
            } catch (ercErr) {
                try {
                    // Fallback: Search by name
                    const searchValue = item[searchKey];
                    const searchRes = await fetchLiferay(`${endpoint}?search=${encodeURIComponent(searchValue)}`);
                    const existing = (searchRes.items || []).find(r => r[searchKey] === searchValue);
                    
                    if (existing) {
                        // Claim by PATCHing ERC
                        await fetchLiferay(`${endpoint}${existing.id}`, {
                            method: "PATCH",
                            body: JSON.stringify({ externalReferenceCode: item.externalReferenceCode })
                        });
                    } else {
                        // Create fresh
                        await fetchLiferay(endpoint, { method: "POST", body: JSON.stringify(item) });
                    }
                } catch (createErr) {
                    if (!String(createErr).includes("CONFLICT") && !String(createErr).includes("409")) {
                        console.error(`Failed ${label} sync [${item.externalReferenceCode}]:`, createErr);
                    }
                }
            }
        }));
    }
};
