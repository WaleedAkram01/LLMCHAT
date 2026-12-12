// async function API_CALL(method, url, data, token = null) {
//     try {
//         const myHeaders = new Headers();
//         myHeaders.append("Content-Type", "application/json");
//         // Append Authorization header if token is provided
//         if (token) {
//             myHeaders.append("Authorization", `Bearer ${token}`);
//         }

//         // Determine the body based on whether data is provided
//         const body = data ? JSON.stringify(data) : null;
//         const requestOptions = {
//             method: method,
//             headers: myHeaders,
//             body: body,
//             redirect: "follow"
//         };

//         const response = await fetch(url, requestOptions);
//         if (response.status > 201) {
//             throw new Error(`Request failed with status ${response.status}`);
//         }

//         const result = await response.json();
//         return result;
//     } catch (error) {
//         throw new Error(`Error while making ${method} request: ${error}`);
//     }
// }

// module.exports = { API_CALL };
