// Fold the actual unpaid envelope at object boundaries so the request
// and challenge are visible together, including the capability declaration.
export function compactRequest(message) {
  const { params, ...header } = message;
  const { _meta, ...call } = params;
  const fields = value => JSON.stringify(value).slice(1, -1);
  const metadata = Object.entries(_meta).map(([key, value]) => {
    const label = '   ' + JSON.stringify(key) + ':';
    const data = JSON.stringify(value);
    return label + (label.length + data.length > 74 ? '\n     ' : '') + data;
  });
  return [
    '{' + fields(header) + ', "params": {',
    '  ' + fields(call) + ',',
    '  "_meta": {',
    metadata.join(',\n') + '}}}',
  ].join('\n');
}

export function syntax(json, paint) {
  return json.replace(
    /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?/g,
    (token, offset) =>
      paint(
        json[offset + token.length] === ':'
          ? '36'
          : token === '"[redacted]"'
            ? '2'
            : token === '"payment_required"'
              ? '1;33'
              : token.startsWith('"')
                ? '32'
                : '35',
        token,
      ),
  );
}

// Seller signatures remain in the saved proof. Avoid printing pages of
// compact JWS in the console when explaining the surrounding fields.
export function messageJSON(message) {
  const duplicate =
    message.result?.structuredContent?.x402Version === 2
      ? JSON.stringify(message.result.structuredContent)
      : undefined;
  return JSON.stringify(
    message,
    (key, value) =>
      key === 'text' && duplicate && value === duplicate
        ? '[same JSON as structuredContent · ' + value.length + ' chars]'
        : (key === 'signature' || key === 'receipt') && typeof value === 'string' && value.length > 80
          ? '[seller JWS · ' + value.length + ' chars]'
          : value,
    2,
  );
}

export function wireLines(wire, paint) {
  return wire.flatMap(([route, message]) => {
    return [
      '',
      paint('1;36', '  ' + route),
      ...syntax(messageJSON(message), paint)
        .split('\n')
        .map(line => '    ' + line),
    ];
  });
}
