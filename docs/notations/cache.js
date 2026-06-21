export function weakPairGet(cache, left, right) { return cache.get(left)?.get(right); }

export function weakPairSet(cache, left, right, value) {
  let values = cache.get(left);
  if (values === undefined) {
    values = new WeakMap();
    cache.set(left, values);
  }
  values.set(right, value);
}
