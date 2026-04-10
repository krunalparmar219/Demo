import Papa from 'papaparse';
import * as XLSX from 'xlsx';

/**
 * Parses a File object (CSV or Excel) into an array of JS objects
 * The keys of the objects are the headers of the file
 */
export const parseFile = (file) => {
    return new Promise((resolve, reject) => {
        const extension = file.name.split('.').pop().toLowerCase();

        if (extension === 'csv') {
            Papa.parse(file, {
                header: true,
                skipEmptyLines: true,
                complete: (results) => {
                    resolve(results.data);
                },
                error: (error) => {
                    reject(error);
                }
            });
        } else if (extension === 'xlsx' || extension === 'xls') {
            const reader = new FileReader();

            reader.onload = (e) => {
                try {
                    const data = e.target.result;
                    const workbook = XLSX.read(data, { type: 'binary' });
                    const firstSheetName = workbook.SheetNames[0];
                    const worksheet = workbook.Sheets[firstSheetName];
                    const json = XLSX.utils.sheet_to_json(worksheet);
                    resolve(json);
                } catch (err) {
                    reject(err);
                }
            };

            reader.onerror = (error) => {
                reject(error);
            };

            reader.readAsBinaryString(file);
        } else {
            reject(new Error(`Unsupported file type: ${extension}`));
        }
    });
};
