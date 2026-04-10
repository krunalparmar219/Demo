import { fetchLiferay } from '../services/apiClient';

/**
 * Robust Sync Helper for Liferay Objects
 */
const syncItem = async (endpoint, item, searchKey, onLog) => {
    const erc = item.externalReferenceCode;
    const label = item[searchKey] || erc;

    try {
        // 1. Check if ERC exists
        await fetchLiferay(`${endpoint}by-external-reference-code/${encodeURIComponent(erc)}`);
        onLog(`Skipping (ERC Exists): ${label}`);
    } catch (ercErr) {
        try {
            // 2. Fallback: Search by name/label if searchKey provided
            const searchValue = item[searchKey];
            if (searchValue) {
                const searchRes = await fetchLiferay(`${endpoint}?search=${encodeURIComponent(searchValue)}`);
                const existing = (searchRes.items || []).find(r => r[searchKey] === searchValue);

                if (existing) {
                    onLog(`Updating (Found by Name): ${label}`);
                    await fetchLiferay(`${endpoint}${existing.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({ externalReferenceCode: erc })
                    });
                    return;
                }
            }

            // 3. Create fresh entry
            await fetchLiferay(endpoint, { method: "POST", body: JSON.stringify(item) });
            onLog(`Created: ${label}`);
        } catch (err) {
            onLog(`Error syncing ${label}: ${err.message}`);
        }
    }
};

export const runGeolocationWorkflow = async (data, onLog) => {
    // Highly resilient value extractor
    const val = (row, key) => {
        if (!row || !key) return null;
        const normalizedKey = key.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
        const found = Object.keys(row).find(rk =>
            rk.toLowerCase().trim().replace(/[^a-z0-9]/g, '') === normalizedKey
        );
        return found ? row[found] : null;
    };

    if (!data || data.length === 0) {
        onLog("Error: The provided data is empty.");
        return;
    }

    onLog(`First row columns: ${Object.keys(data[0]).join(', ')}`);

    const states = new Map();
    const districts = new Map();
    const divisions = new Map();
    const subDivisions = new Map();
    const talukas = new Map();
    const villages = new Map();

    data.forEach(row => {
        // Helper to generate clean, readable ERCs from names
        const makeERC = (prefix, name, fallback) => {
            const cleanName = (name || fallback || "").toString().trim().toUpperCase().replace(/\s+/g, '_').replace(/[^A-Z0-9_]/g, '');
            return cleanName ? `${prefix}_${cleanName}` : null;
        };

        // 1. State
        const sName = val(row, 'stateName') || val(row, 'state');
        const sERC = makeERC('STATE', sName, val(row, 'stateERC') || val(row, 'stateId'));

        if (sERC && !states.has(sERC)) {
            states.set(sERC, {
                externalReferenceCode: sERC,
                stateName: sName || sERC
            });
        }

        // 2. Division (Links to State)
        const divName = val(row, 'divisionName') || val(row, 'division');
        const divERC = makeERC('DIV', divName, val(row, 'divisionERC') || val(row, 'divisionId'));
        if (divERC && !divisions.has(divERC)) {
            divisions.set(divERC, {
                externalReferenceCode: divERC,
                divisionId: parseInt(val(row, 'divisionId') || 0, 10),
                divisionName: divName || divERC,
                r_states_c_stateERC: sERC
            });
        }

        // 3. District (Links to Division)
        const distName = val(row, 'districtName') || val(row, 'districtname') || val(row, 'district');
        const dERC = makeERC('DIST', distName, val(row, 'districtERC') || val(row, 'districtID'));
        if (dERC && !districts.has(dERC)) {
            districts.set(dERC, {
                externalReferenceCode: dERC,
                districtId: parseInt(val(row, 'districtID') || 0, 10),
                districtName: distName || dERC,
                r_divisions_c_divisionERC: divERC
            });
        }

        // 4. SubDivision (Links to District)
        const sdName = val(row, 'subDivisionName') || val(row, 'subdivisionname') || val(row, 'subDivision');
        const sdERC = makeERC('SUBDIV', sdName, val(row, 'subDivisionERC') || val(row, 'subDivisionId'));
        if (sdERC && !subDivisions.has(sdERC)) {
            subDivisions.set(sdERC, {
                externalReferenceCode: sdERC,
                subDivisionId: parseInt(val(row, 'subDivisionId') || 0, 10),
                subDivisionName: sdName || sdERC,
                r_districts_c_districtERC: dERC
            });
        }

        // 5. Taluka (Links to SubDivision)
        const talName = val(row, 'talukaName') || val(row, 'taluka');
        const tERC = makeERC('TALUKA', talName, val(row, 'talukaERC') || val(row, 'talukaID'));
        if (tERC && !talukas.has(tERC)) {
            talukas.set(tERC, {
                externalReferenceCode: tERC,
                talukaId: parseInt(val(row, 'talukaID') || 0, 10),
                talukaName: talName || tERC,
                r_subDivisions_c_subDivisionERC: sdERC
            });
        }

        // 6. Village (Links to Taluka)
        const villName = val(row, 'villageName') || val(row, 'groupname') || val(row, 'village');
        const vERC = makeERC('VILL', villName, val(row, 'villageERC') || val(row, 'groupvillageid') || val(row, 'villageId'));
        if (vERC && !villages.has(vERC)) {
            villages.set(vERC, {
                externalReferenceCode: vERC,
                villageId: parseInt(val(row, 'villageId') || val(row, 'groupvillageid') || 0, 10),
                villageName: villName || vERC,
                r_taluka_c_talukaERC: tERC
            });
        }
    });

    onLog(`Hierarchy: ${states.size} States, ${districts.size} Districts, ${divisions.size} Divisions, ${subDivisions.size} SubDivisions, ${talukas.size} Talukas, ${villages.size} Villages.`);

    if (states.size === 0 && districts.size > 0) {
        onLog("WARNING: No State data found. Using placeholders.");
    }

    onLog("--- Phase 1: States ---");
    for (const item of states.values()) await syncItem('/o/c/states/', item, 'stateName', onLog);

    onLog("--- Phase 2: Divisions ---");
    for (const item of divisions.values()) await syncItem('/o/c/divisions/', item, 'divisionName', onLog);

    onLog("--- Phase 3: Districts ---");
    for (const item of districts.values()) await syncItem('/o/c/districts/', item, 'districtName', onLog);

    onLog("--- Phase 4: SubDivisions ---");
    for (const item of subDivisions.values()) await syncItem('/o/c/subdivisions/', item, 'subDivisionName', onLog);

    onLog("--- Phase 5: Talukas ---");
    for (const item of talukas.values()) await syncItem('/o/c/talukas/', item, 'talukaName', onLog);

    onLog("--- Phase 6: Villages ---");
    for (const item of villages.values()) await syncItem('/o/c/villages/', item, 'villageName', onLog);

    onLog("Orchestration Cycle Complete.");
};
