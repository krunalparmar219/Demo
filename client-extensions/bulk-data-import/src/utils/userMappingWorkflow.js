import { fetchLiferay } from '../services/apiClient';

// Helper to standardize email address from uName
const getEmail = (uName) => {
    if (!uName) return '';
    const trimmed = String(uName).trim();
    if (trimmed.includes('@')) return trimmed;
    return `${trimmed.split(' ').join('.').toLowerCase()}@sarvaha.com`;
};

const sleep = (ms) => new Promise(res => setTimeout(res, ms));

const syncHierarchyLevel = async (onLog, label, items, endpoint, searchKey, batchSize = 10) => {
    onLog(`Syncing ${items.length} ${label}...`);
    const idMap = new Map();

    for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        await Promise.all(chunk.map(async (item) => {
            let record;
            try {
                record = await fetchLiferay(`${endpoint}by-external-reference-code/${item.externalReferenceCode}`);
            } catch (ercErr) {
                try {
                    const searchValue = item[searchKey];
                    const searchRes = await fetchLiferay(`${endpoint}?search=${encodeURIComponent(searchValue)}`);
                    const existing = (searchRes.items || []).find(r => r[searchKey] === searchValue);

                    if (existing) {
                        record = await fetchLiferay(`${endpoint}${existing.id}`, {
                            method: "PATCH",
                            body: JSON.stringify({ externalReferenceCode: item.externalReferenceCode })
                        });
                    } else {
                        record = await fetchLiferay(endpoint, { method: "POST", body: JSON.stringify(item) });
                    }
                } catch (createErr) {
                    const errStr = String(createErr);
                    const isConflict = errStr.includes("CONFLICT") || errStr.includes("409") || errStr.includes("already in use");
                    if (!isConflict) {
                        onLog(`Failed ${label} sync [${item.externalReferenceCode}]: ${createErr.message}`);
                    }
                }
            }
            if (record && record.id) idMap.set(item.externalReferenceCode, record.id);
        }));
    }
    return idMap;
};

const getERC = (type, id) => `${type}_${id}`;

export const runUserMappingWorkflow = async (data, onLog) => {
    const objectName = 'userdatas';
    const batchSize = 10;

    try {
        onLog('Analyzing data and Pre-fetching Master Hierarchy (States, Divisions, Districts, SubDivisions, Talukas, Villages)...');

        const fetchAll = async (endpoint) => {
            const r = await fetchLiferay(`${endpoint}?pageSize=1000`);
            return r.items || [];
        };

        // 0. Pre-fetch Master geolocations
        const [mStates, mDistricts, mDivisions, mSubDivisions, mTalukas, mVillages] = await Promise.all([
            fetchAll('/o/c/states/'),
            fetchAll('/o/c/districts/'),
            fetchAll('/o/c/divisions/'),
            fetchAll('/o/c/subdivisions/'),
            fetchAll('/o/c/talukas/'),
            fetchAll('/o/c/villages/')
        ]);

        const masterCache = {
            states: new Map(mStates.map(x => [x.stateID || x.stateId || x.id, x])),
            districts: new Map(mDistricts.map(x => [x.districtID || x.districtId || x.id, x])),
            divisions: new Map(mDivisions.map(x => [x.divisionID || x.divisionId || x.id, x])),
            subDivisions: new Map(mSubDivisions.map(x => [x.subDivisionID || x.subDivisionId || x.id, x])),
            talukas: new Map(mTalukas.map(x => [x.talukaID || x.talukaId || x.id, x])),
            villages: new Map(mVillages.map(x => [x.groupVillageID || x.villageID || x.villageId || x.id, x]))
        };

        const nameMap = {
            states: new Map(mStates.map(x => [String(x.stateName || '').toLowerCase().trim(), x.stateID || x.stateId || x.id])),
            districts: new Map(mDistricts.map(x => [String(x.districtName || '').toLowerCase().trim(), x.districtID || x.districtId || x.id])),
            divisions: new Map(mDivisions.map(x => [String(x.divisionName || '').toLowerCase().trim(), x.divisionID || x.divisionId || x.id])),
            subDivisions: new Map(mSubDivisions.map(x => [String(x.subDivisionName || '').toLowerCase().trim(), x.subDivisionID || x.subDivisionId || x.id])),
            talukas: new Map(mTalukas.map(x => [String(x.talukaName || '').toLowerCase().trim(), x.talukaID || x.talukaId || x.id])),
            villages: new Map(mVillages.map(x => [String(x.villageName || x.groupName || '').toLowerCase().trim(), x.groupVillageID || x.villageID || x.villageId || x.id]))
        };

        const uniqueLevels = new Map();
        const uniqueRolesSet = new Set();
        const roleCategoryMap = new Map();
        const uniqueUsersMap = new Map();
        const objectEntries = [];

        // Pre-fetch helper for async row processing
        const rowData = [];
        for (let i = 0; i < data.length; i++) rowData.push({ row: data[i], index: i });

        for (const { row, index } of rowData) {
            const val = (name) => {
                if (!row) return '';
                const k = Object.keys(row).find(rk => rk.toLowerCase().replace(/[\s_]/g, '') === name.toLowerCase().replace(/[\s_]/g, ''));
                return row[k] !== undefined ? row[k] : '';
            };

            // 1. Level Extraction
            const lvlType = parseInt(val('LevelType') || val('Level Type'), 10);
            const lvlName = val('LevelName') || val('Level Name');
            if (lvlType && lvlName) {
                const lvlKey = `${lvlType}_${lvlName}`;
                if (!uniqueLevels.has(lvlKey)) {
                    uniqueLevels.set(lvlKey, {
                        levelType: lvlType,
                        levelName: lvlName,
                        externalReferenceCode: `LVL_${lvlType}_${lvlName.replace(/\s+/g, '_').toUpperCase()}`
                    });
                }
            }

            // 2. Identity
            const uName = val('uName') || val('UserName') || val('User Name');
            if (uName) {
                const rName = (val('RoleName') || val('Role Name'))?.trim();
                const fName = val('Firstname') || val('First Name') || String(uName).split(' ')[0] || 'User';
                const lName = val('Lastname') || val('Last Name') || String(uName).split(' ').slice(1).join(' ') || 'Name';

                if (rName) {
                    uniqueRolesSet.add(rName);
                    let catValue = null;
                    for (const key of Object.keys(row)) {
                        const kLower = key.toLowerCase();
                        if (kLower.includes('cat') || kLower.includes('mapping')) {
                            catValue = row[key]; break;
                        }
                    }
                    if (catValue) roleCategoryMap.set(rName, catValue.toString().trim());
                }

                const email = getEmail(uName);
                if (!uniqueUsersMap.has(email)) {
                    uniqueUsersMap.set(email, {
                        emailAddress: email,
                        alternateName: String(uName).replace(/\s+/g, '_').toLowerCase(),
                        givenName: fName, familyName: lName, password: 'Pass@123', externalReferenceCode: email,
                        uName: uName,
                        roleName: rName || ''
                    });
                }

                // 3. Hierarchy Enrichment (Relational Derivation)
                const vIdInput = parseInt(val('village_code') || val('villageId') || val('VillageId') || val('Village') || val('GroupName') || val('groupName'), 10);
                const enrichedGeo = {
                    stateID: 0, stateName: '',
                    divisionID: 0, divisionName: '',
                    districtID: 0, districtName: '',
                    subDivisionID: 0, subDivisionName: '',
                    talukaID: 0, talukaName: '',
                    groupVillageID: vIdInput || 0,
                    groupName: ''
                };

                const getMValByCase = (obj, key) => {
                    if (!obj) return null;
                    const k = Object.keys(obj).find(rk => rk.toLowerCase() === key.toLowerCase());
                    return obj[k];
                };

                const findRelId = (obj, relName) => {
                    if (!obj) return 0;
                    const relNameLower = relName.toLowerCase();
                    const exact = getMValByCase(obj, `${relName}Id`) || getMValByCase(obj, `${relName}ID`);
                    if (exact) return parseInt(exact, 10);
                    const foundKey = Object.keys(obj).find(k => {
                        const kl = k.toLowerCase();
                        return kl.startsWith('r_') && kl.endsWith('id') && kl.includes(relNameLower);
                    });
                    if (foundKey) return parseInt(obj[foundKey], 10);
                    const objKey = Object.keys(obj).find(k => {
                        const kl = k.toLowerCase();
                        return kl.startsWith('r_') && kl.includes(relNameLower) && !kl.endsWith('id') && !kl.endsWith('erc');
                    });
                    return (objKey && obj[objKey]?.id) ? parseInt(obj[objKey].id, 10) : 0;
                };

                const traceHierarchy = (vObj) => {
                    if (!vObj) return;
                    enrichedGeo.groupVillageID = vObj.groupVillageID || vObj.villageID || vObj.villageId || vObj.id;
                    enrichedGeo.groupName = getMValByCase(vObj, 'villageName') || getMValByCase(vObj, 'groupName') || enrichedGeo.groupName;

                    const tId = findRelId(vObj, 'taluka');
                    const tlk = masterCache.talukas.get(tId);
                    if (tlk) {
                        enrichedGeo.talukaID = tId; enrichedGeo.talukaName = getMValByCase(tlk, 'talukaName');
                        const sdId = findRelId(tlk, 'subDivision');
                        const sdiv = masterCache.subDivisions.get(sdId);
                        if (sdiv) {
                            enrichedGeo.subDivisionID = sdId; enrichedGeo.subDivisionName = getMValByCase(sdiv, 'subDivisionName');
                            const dtId = findRelId(sdiv, 'district');
                            const dist = masterCache.districts.get(dtId);
                            if (dist) {
                                enrichedGeo.districtID = dtId; enrichedGeo.districtName = getMValByCase(dist, 'districtName');
                                const divId = findRelId(dist, 'division');
                                const div = masterCache.divisions.get(divId);
                                if (div) {
                                    enrichedGeo.divisionID = divId; enrichedGeo.divisionName = getMValByCase(div, 'divisionName');
                                    const stId = findRelId(div, 'state');
                                    const st = masterCache.states.get(stId);
                                    if (st) {
                                        enrichedGeo.stateID = stId; enrichedGeo.stateName = getMValByCase(st, 'stateName');
                                    }
                                }
                            }
                        }
                    }
                };

                const vil = masterCache.villages.get(vIdInput);
                if (vil) {
                    traceHierarchy(vil);
                }

                // Fallback by Name (Aggressive detection)
                const vnNameRaw = String(val('village_name') || val('Village') || val('GroupName') || val('groupName') || '');
                const vnName = vnNameRaw.toLowerCase().trim();
                const tName = String(val('taluka_name') || val('Taluka') || val('tlk_name') || '').toLowerCase().trim();
                const sdName = String(val('subdivision_name') || val('SubDivision') || val('Sub Division') || '').toLowerCase().trim();
                const distName = String(val('district_name') || val('District') || '').toLowerCase().trim();
                const divName = String(val('division_name') || val('Division') || '').toLowerCase().trim();
                const stName = String(val('state_name') || val('State') || 'maharashtra').toLowerCase().trim();

                // DEEP SEARCH FALLBACK FOR VILLAGE (If cache limited to 1000 misses it)
                if (!enrichedGeo.groupVillageID && vnName) {
                    const cachedId = nameMap.villages.get(vnName);
                    if (cachedId) {
                        const cachedObj = masterCache.villages.get(cachedId);
                        if (cachedObj) traceHierarchy(cachedObj);
                    } else {
                        try {
                            const searchRes = await fetchLiferay(`/o/c/villages/?search=${encodeURIComponent(vnNameRaw)}`);
                            const found = (searchRes.items || []).find(v => String(v.villageName || v.groupName || '').toLowerCase() === vnName);
                            if (found) traceHierarchy(found);
                        } catch (e) { }
                    }
                }
                if (!enrichedGeo.talukaID && tName) enrichedGeo.talukaID = nameMap.talukas.get(tName) || 0;
                if (!enrichedGeo.districtID && distName) enrichedGeo.districtID = nameMap.districts.get(distName) || 0;
                if (!enrichedGeo.divisionID && divName) enrichedGeo.divisionID = nameMap.divisions.get(divName) || 0;
                if (!enrichedGeo.stateID && stName) enrichedGeo.stateID = nameMap.states.get(stName) || 0;
                if (!enrichedGeo.subDivisionID && sdName) enrichedGeo.subDivisionID = nameMap.subDivisions.get(sdName) || 0;

                // Sync Names from Cache
                if (enrichedGeo.talukaID) enrichedGeo.talukaName = masterCache.talukas.get(enrichedGeo.talukaID)?.talukaName || enrichedGeo.talukaName;
                if (enrichedGeo.districtID) enrichedGeo.districtName = masterCache.districts.get(enrichedGeo.districtID)?.districtName || enrichedGeo.districtName;
                if (enrichedGeo.divisionID) enrichedGeo.divisionName = masterCache.divisions.get(enrichedGeo.divisionID)?.divisionName || enrichedGeo.divisionName;
                if (enrichedGeo.stateID) enrichedGeo.stateName = masterCache.states.get(enrichedGeo.stateID)?.stateName || enrichedGeo.stateName;
                if (enrichedGeo.subDivisionID) enrichedGeo.subDivisionName = masterCache.subDivisions.get(enrichedGeo.subDivisionID)?.subDivisionName || enrichedGeo.subDivisionName;

                objectEntries.push({
                    externalReferenceCode: `UD_MAP_${String(uName).replace(/\s+/g, '_').toUpperCase()}`,
                    roleName: rName || '',
                    uName: uName,
                    levelName: lvlName,
                    levelType: lvlType || 1,
                    entityTypeName: val('EntityTypeName') || val('Entity Type Name'),
                    ...enrichedGeo,
                    // Redundancy ID casing
                    districtID: enrichedGeo.districtID,
                    divisionID: enrichedGeo.divisionID,
                    talukaID: enrichedGeo.talukaID,
                    groupVillageID: enrichedGeo.groupVillageID,
                    subDivisionID: enrichedGeo.subDivisionID,
                    stateID: enrichedGeo.stateID,

                    districtId: enrichedGeo.districtID,
                    divisionId: enrichedGeo.divisionID,
                    talukaId: enrichedGeo.talukaID,
                    villageId: enrichedGeo.groupVillageID,
                    subDivisionId: enrichedGeo.subDivisionID,
                    stateId: enrichedGeo.stateID,

                    // Definitve Relationship Mapping
                    r_state_c_stateId: enrichedGeo.stateID,
                    r_district_c_districtId: enrichedGeo.districtID,
                    r_division_c_divisionId: enrichedGeo.divisionID,
                    r_subDivision_c_subDivisionId: enrichedGeo.subDivisionID,
                    r_talukas_c_talukaId: enrichedGeo.talukaID,
                    r_village_c_villageId: enrichedGeo.groupVillageID,

                    _metaERCs: {
                        state: getERC('ST', enrichedGeo.stateID),
                        district: getERC('DT', enrichedGeo.districtID),
                        division: getERC('DIV', enrichedGeo.divisionID),
                        subDivision: getERC('SDIV', enrichedGeo.subDivisionID),
                        taluka: getERC('TLK', enrichedGeo.talukaID),
                        village: getERC('VIL', enrichedGeo.groupVillageID),
                        level: `LVL_${lvlType}_${lvlName.replace(/\s+/g, '_').toUpperCase()}`
                    }
                });
            }
        }

        onLog(`State: ${uniqueRolesSet.size} roles, ${uniqueUsersMap.size} users, ${objectEntries.length} data entries identified.`);

        // Phase 1: Levels
        const levelIdMap = await syncHierarchyLevel(onLog, 'Levels', Array.from(uniqueLevels.values()), '/o/c/levels/', 'levelName', batchSize);

        // Phase 2: Roles
        onLog("Syncing Roles...");
        for (const roleName of uniqueRolesSet) {
            const roleErc = `ROLE_${roleName.replace(/\s+/g, '_').toUpperCase()}`;
            try {
                await fetchLiferay(`/o/headless-admin-user/v1.0/roles/by-external-reference-code/${encodeURIComponent(roleErc)}`);
            } catch (err) {
                await fetchLiferay(`/o/headless-admin-user/v1.0/roles`, {
                    method: 'POST',
                    body: JSON.stringify({
                        externalReferenceCode: roleErc,
                        name: roleName,
                        name_i18n: { "en_US": roleName },
                        roleType: "regular"
                    })
                }).catch(re => !String(re).includes('CONFLICT') && onLog(`Role Error: ${re.message}`));
            }
        }

        // Phase 3: Users
        onLog("Syncing Users...");
        const usersArray = Array.from(uniqueUsersMap.values());
        const emailToUserIdMap = new Map();
        for (let iUsr = 0; iUsr < usersArray.length; iUsr += batchSize) {
            if (iUsr > 0 && iUsr % 100 === 0) {
                onLog(`User Sync Phase: ${usersArray.length - iUsr} users remaining...`);
                await sleep(500);
            }
            const userChunk = usersArray.slice(iUsr, iUsr + batchSize);
            await Promise.all(userChunk.map(async (u) => {
                let userRecord;
                try {
                    userRecord = await fetchLiferay(`/o/headless-admin-user/v1.0/user-accounts/by-external-reference-code/${encodeURIComponent(u.emailAddress)}`);
                    userRecord = await fetchLiferay(`/o/headless-admin-user/v1.0/user-accounts/by-external-reference-code/${encodeURIComponent(u.emailAddress)}`, {
                        method: 'PATCH', body: JSON.stringify({
                            givenName: u.givenName,
                            familyName: u.familyName,
                            alternateName: u.alternateName
                        })
                    });
                } catch (eU) {
                    try {
                        userRecord = await fetchLiferay(`/o/headless-admin-user/v1.0/user-accounts`, {
                            method: 'POST', body: JSON.stringify({
                                externalReferenceCode: u.emailAddress,
                                emailAddress: u.emailAddress,
                                givenName: u.givenName,
                                familyName: u.familyName,
                                alternateName: u.alternateName,
                                password: u.uName
                            })
                        });
                    } catch (eC) { /* Skip if exists */ }
                }
                if (userRecord && userRecord.id) emailToUserIdMap.set(u.emailAddress, userRecord.id);
            }));
        }

        // Phase 4: Role Mappings
        onLog("Syncing Role-Category Mappings...");
        for (const [rNameMapping, categoryValMapping] of roleCategoryMap.entries()) {
            try {
                const roleErcMapping = `ROLE_${rNameMapping.replace(/\s+/g, '_').toUpperCase()}`;
                const rObjMapping = await fetchLiferay(`/o/headless-admin-user/v1.0/roles/by-external-reference-code/${encodeURIComponent(roleErcMapping)}`);
                const rIdMapping = rObjMapping.id;
                const rcmErcMapping = `RCM_${rIdMapping}_${categoryValMapping.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
                try {
                    await fetchLiferay(`/o/c/rolecategorymappings/by-external-reference-code/${encodeURIComponent(rcmErcMapping)}`);
                } catch (eRcm) {
                    await fetchLiferay(`/o/c/rolecategorymappings/`, {
                        method: 'POST',
                        body: JSON.stringify({
                            externalReferenceCode: rcmErcMapping,
                            categoryRole: categoryValMapping,
                            roleId: parseInt(rIdMapping, 10),
                            roleName: rNameMapping,
                            taxonomyCategoryBriefs: []
                        })
                    });
                }
            } catch (eRM) { }
        }

        // Phase 5: Role Associations
        onLog("Assigning Roles to Users...");
        for (const userAssoc of uniqueUsersMap.values()) {
            const uIdAssoc = emailToUserIdMap.get(userAssoc.emailAddress);
            if (!uIdAssoc || !userAssoc.roleName) continue;
            const rolesListAssoc = userAssoc.roleName.split(',').map(r => r.trim()).filter(v => v);
            for (const rNameList of rolesListAssoc) {
                const rErcList = `ROLE_${rNameList.replace(/\s+/g, '_').toUpperCase()}`;
                try {
                    const rObjList = await fetchLiferay(`/o/headless-admin-user/v1.0/roles/by-external-reference-code/${encodeURIComponent(rErcList)}`);
                    await fetchLiferay(`/o/headless-admin-user/v1.0/roles/${rObjList.id}/association/user-account/${uIdAssoc}`, { method: 'POST' });
                } catch (eA) { }
            }
        }

        // Phase 6: Object Entries (The "Overkill" Engine)
        onLog(`Importing ${objectEntries.length} User Data records with Overkill Relationship Engine...`);
        for (let iObj = 0; iObj < objectEntries.length; iObj += batchSize) {
            if (iObj > 0 && iObj % 100 === 0) {
                onLog(`Core Data Phase: ${objectEntries.length - iObj} records remaining...`);
                await sleep(500);
            }
            const objectChunk = objectEntries.slice(iObj, iObj + batchSize);
            await Promise.all(objectChunk.map(async (entry) => {
                let currentEntryRecord;
                const levelERC = entry._metaERCs?.level;
                try {
                    const payloadFinal = { ...entry };
                    const userIdFinal = emailToUserIdMap.get(getEmail(entry.uName));
                    if (userIdFinal) {
                        payloadFinal.userId = Number(userIdFinal);
                        payloadFinal.UserId = Number(userIdFinal);
                    }

                    // Level Association
                    const levelIdFromMap = levelIdMap.get(levelERC);
                    if (levelIdFromMap) {
                        payloadFinal.levelId = Number(levelIdFromMap);
                        payloadFinal.levelID = Number(levelIdFromMap);
                        payloadFinal.r_level_c_levelId = Number(levelIdFromMap);
                    }

                    // --- OVERKILL PERSISTENCE ENGINE ---
                    const overkillRels = [
                        { key: 'state', id: entry.stateID },
                        { key: 'district', id: entry.districtID },
                        { key: 'division', id: entry.divisionID },
                        { key: 'subDivision', id: entry.subDivisionID },
                        { key: 'taluka', id: entry.talukaID },
                        { key: 'talukas', id: entry.talukaID },
                        { key: 'village', id: entry.groupVillageID },
                        { key: 'level', id: levelIdFromMap }
                    ];

                    overkillRels.forEach(relItem => {
                        if (!relItem.id) return;
                        const finalRelIdValue = Number(relItem.id);
                        const pluralRelKey = relItem.key.endsWith('s') ? relItem.key : (relItem.key === 'subDivision' ? 'subDivisions' : `${relItem.key}s`);
                        const masterDataObj = masterCache[pluralRelKey]?.get(finalRelIdValue) || { externalReferenceCode: '' };
                        const masterErcValue = masterDataObj.externalReferenceCode;

                        payloadFinal[`r_${relItem.key}_c_${relItem.key}Id`] = finalRelIdValue;
                        payloadFinal[`r_${relItem.key}_c_${relItem.key}`] = { id: finalRelIdValue };
                        payloadFinal[`r_${relItem.key}s_c_${relItem.key}Id`] = finalRelIdValue;
                        payloadFinal[`r_${relItem.key}s_c_${relItem.key}`] = { id: finalRelIdValue };
                        payloadFinal[`${relItem.key}ID`] = finalRelIdValue;
                        payloadFinal[`${relItem.key}Id`] = finalRelIdValue;

                        if (masterErcValue) {
                            payloadFinal[`r_${relItem.key}_c_${relItem.key}ERC`] = masterErcValue;
                            payloadFinal[`r_${relItem.key}s_c_${relItem.key}ERC`] = masterErcValue;
                        }
                    });

                    try {
                        currentEntryRecord = await fetchLiferay(`/o/c/${objectName}/`, { method: "POST", body: JSON.stringify(payloadFinal) });
                    } catch (ePost) {
                        const eStr = String(ePost);
                        if (eStr.includes("409") || eStr.includes("Conflict") || eStr.includes("400") || eStr.includes("already in use")) {
                            onLog(`Record exists, updating [${entry.uName}]...`);
                            currentEntryRecord = await fetchLiferay(`/o/c/${objectName}/by-external-reference-code/${encodeURIComponent(entry.externalReferenceCode)}`, {
                                method: 'PATCH',
                                body: JSON.stringify(payloadFinal)
                            });
                        } else {
                            onLog(`Record Error [${entry.uName}]: ${ePost.message}`);
                        }
                    }
                } catch (eFinal) {
                    onLog(`Record Error [${entry.uName}]: ${eFinal.message}`);
                }

                // Final aggressive association retry
                if (currentEntryRecord?.id) {
                    const performFinalAssoc = async (relLabel, ercValue) => {
                        if (!ercValue || ercValue.endsWith('_0')) return;
                        const variantsList = [relLabel, relLabel === 'taluka' ? 'talukas' : relLabel, `r_${relLabel}_c_${relLabel}`, `r_userdatas_c_${relLabel}`];
                        for (const variantItem of variantsList) {
                            try {
                                const relUrlPath = relLabel.toLowerCase();
                                const relatedEntryObj = await fetchLiferay(`/o/c/${relUrlPath}s/by-external-reference-code/${encodeURIComponent(ercValue)}`);
                                if (relatedEntryObj?.id) {
                                    await fetchLiferay(`/o/c/${objectName}/${currentEntryRecord.id}/${variantItem}/association/${relatedEntryObj.id}`, { method: 'POST' });
                                }
                            } catch (eAssoc) { }
                        }
                    };
                    await performFinalAssoc('state', entry._metaERCs.state);
                    await performFinalAssoc('district', entry._metaERCs.district);
                    await performFinalAssoc('division', entry._metaERCs.division);
                    await performFinalAssoc('subDivision', entry._metaERCs.subDivision);
                    await performFinalAssoc('taluka', entry._metaERCs.taluka);
                    await performFinalAssoc('village', entry._metaERCs.village);
                    await performFinalAssoc('level', levelERC);
                }
            }));
        }

        onLog("Bulk Import Workflow Completed Successfully.");
    } catch (error) {
        onLog(`FATAL ERROR: ${error.message}`);
        throw error;
    }
};
