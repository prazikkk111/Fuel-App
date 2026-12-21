import { search } from '../lib/prices.mjs';

export function GET(request) {
  return search(new URL(request.url).searchParams.get('q'));
}
