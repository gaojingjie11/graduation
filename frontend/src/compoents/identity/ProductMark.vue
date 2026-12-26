<template>
  <svg
    class="product-mark"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M 26.2 22.8 C 23.2 11.8, 35.8 4.8, 48.2 11.8 C 54.4 15.3, 55.8 23.5, 51.8 29.8 C 51.8 22.0, 46.2 16.0, 38.4 16.0 C 32.0 16.0, 27.5 18.8, 26.2 22.8 Z"
      fill="currentColor"
      transform="rotate(-15 32 32)"
    />
    <path
      d="M 26.2 22.8 C 23.2 11.8, 35.8 4.8, 48.2 11.8 C 54.4 15.3, 55.8 23.5, 51.8 29.8 C 51.8 22.0, 46.2 16.0, 38.4 16.0 C 32.0 16.0, 27.5 18.8, 26.2 22.8 Z"
      fill="currentColor"
      transform="rotate(105 32 32)"
    />
    <path
      d="M 26.2 22.8 C 23.2 11.8, 35.8 4.8, 48.2 11.8 C 54.4 15.3, 55.8 23.5, 51.8 29.8 C 51.8 22.0, 46.2 16.0, 38.4 16.0 C 32.0 16.0, 27.5 18.8, 26.2 22.8 Z"
      fill="currentColor"
      transform="rotate(225 32 32)"
    />
  </svg>
</template>

<style scoped>
.product-mark {
  display: block;
  width: 32px;
  height: 32px;
  flex: none;
  color: #0a0c10;
  transition: color 180ms ease;
}
:global(html.dark .product-mark) {
  color: #f8fafc;
}
</style>
